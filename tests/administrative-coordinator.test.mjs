import { test, expect } from "vite-plus/test";
import { resolve, join } from "node:path";
import { tmpdir } from "node:os";
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  rmSync,
  openSync,
  closeSync,
  constants,
} from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { launch, stop } from "./source-fixture.mjs";
import { controller, keyService, transportEnvironment } from "./fixtures/administrative-jwks.mjs";

async function setup(run, environment = {}) {
  const service = await keyService([]);
  const child = launch(resolve("tests/fixtures/administrative-coordinator-runner.mjs"), [], {
    ...transportEnvironment(service),
    ...environment,
  });
  const control = controller(child);
  let serial = 0;
  const observations = { signatureBlocked: 0, helper: 0 };
  const waiting = new Map();
  const receive = (message) => {
    if (message.administrative === "helper") observations.helper++;
    if (message.signatureBlocked) observations.signatureBlocked++;
    if (message.task23) {
      waiting.get(message.id)?.(message);
      waiting.delete(message.id);
    }
  };
  child.child.on("message", receive);
  const call = (action, data = {}) => {
    const id = ++serial;
    const result = new Promise((resolveResult) => waiting.set(id, resolveResult));
    child.child.send({ task23: true, id, action, ...data });
    return {
      id,
      result: result.then((message) => {
        expect(message.failed === true).toBe(false);
        return message.value;
      }),
    };
  };
  const rpc = (action, data) => call(action, data).result;
  try {
    const keys = await new Promise((resolveReady) =>
      child.child.on("message", (message) => {
        if (message.task23Ready) resolveReady(message.keys);
      }),
    );
    service.set({ keys: [keys[0]] });
    await run({ service, control, keys, rpc, call, observations });
    expect(control.counts.egress).toBe(0);
    child.child.send({ task23: true, action: "exit" });
    const ended = await child.done;
    expect(ended.code).toBe(0);
    expect(ended.stdout.length + ended.stderr.length).toBe(0);
    expect(await service.idle()).toBe(true);
  } finally {
    control.close();
    child.child.removeListener("message", receive);
    await stop(child);
    await service.close();
  }
}

// Bound each overlap phase independently of the fixture watchdog and production deadlines.
async function overlapPhase(promise) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("Refresh overlap phase deadline")), 1000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function overlapObserved(predicate) {
  const deadline = performance.now() + 1000;
  while (!(await predicate())) {
    if (performance.now() >= deadline) throw new Error("Refresh overlap observation deadline");
    await new Promise((done) => setImmediate(done));
  }
}

async function withOverlapSignature(run) {
  const directory = mkdtempSync(join(tmpdir(), "administrative-overlap-"));
  const fifo = join(directory, "signature.fifo");
  let descriptor;
  let fallback;
  const release = () => {
    if (descriptor === undefined)
      descriptor = openSync(fifo, constants.O_RDWR | constants.O_NONBLOCK);
  };
  try {
    execFileSync("mkfifo", [fifo], { timeout: 1000 });
    await setup(
      async (context) => {
        try {
          // Release inside setup, before its child teardown, even if a phase fails.
          fallback = setTimeout(release, 2500);
          await run({
            ...context,
            fifo,
            release,
            held: () => descriptor === undefined,
          });
        } finally {
          clearTimeout(fallback);
          release();
        }
      },
      { UV_THREADPOOL_SIZE: "1" },
    );
  } finally {
    clearTimeout(fallback);
    if (descriptor !== undefined) closeSync(descriptor);
    rmSync(directory, { recursive: true, force: true });
  }
}

test.each(["unchanged", "removed", "replaced"])(
  "refresh overlap rechecks in-flight native verification when A is %s",
  async (rotation) => {
    await withOverlapSignature(
      async ({ rpc, call, service, control, keys, observations, fifo, release, held }) => {
        const warm = call("verify");
        expect(await overlapPhase(warm.result)).toBe(true);
        await control.advance({ monotonic: 30001 });
        const headers = control.counts.headers;
        service.set({ hold: "body" });
        const unknown = call("verify", { key: 1 });
        await overlapObserved(() => control.counts.headers === headers + 1);
        await overlapPhase(rpc("observeSignatures"));
        const known = call("verify", { reuse: warm.id, signatureHold: fifo });
        let knownSettled = false;
        void known.result.then(
          () => {
            knownSettled = true;
          },
          () => {
            knownSettled = true;
          },
        );
        await overlapObserved(() => observations.signatureBlocked === 1);
        const refreshed =
          rotation === "unchanged"
            ? keys
            : rotation === "removed"
              ? [keys[1]]
              : [{ ...keys[1], kid: keys[0].kid }, keys[1]];
        service.release({ keys: refreshed });
        // Both real native verification jobs must be queued before releasing the worker.
        await overlapObserved(async () => (await overlapPhase(rpc("signatureCount"))) === 2);
        expect(knownSettled).toBe(false);
        expect(held()).toBe(true);
        release();
        expect(await overlapPhase(unknown.result)).toBe(true);
        expect(await overlapPhase(known.result)).toBe(rotation === "unchanged");
        expect(await overlapPhase(rpc("verify", { reuse: warm.id }))).toBe(
          rotation === "unchanged",
        );
        if (rotation === "replaced") {
          const replacement = call("verify", { key: 1, header: { kid: keys[0].kid } });
          expect(await overlapPhase(replacement.result)).toBe(true);
          expect(await overlapPhase(rpc("current", { target: replacement.id }))).toBe(true);
        }
        expect(await overlapPhase(rpc("current", { target: known.id }))).toBe(
          rotation === "unchanged",
        );
        expect(await overlapPhase(rpc("current", { target: unknown.id }))).toBe(true);
        expect(service.calls()).toBe(2);
      },
    );
  },
);

test("refresh overlap cancels the last key waiter while unrelated native verification remains pending", async () => {
  await withOverlapSignature(
    async ({ rpc, call, service, control, observations, keys, fifo, release, held }) => {
      const warm = call("verify");
      expect(await overlapPhase(warm.result)).toBe(true);
      await control.advance({ monotonic: 30001 });
      const headers = control.counts.headers;
      service.set({ hold: "body" });
      const unknown = call("verify", { key: 1 });
      await overlapObserved(() => control.counts.headers === headers + 1);
      await overlapPhase(rpc("observeSignatures"));
      const known = call("verify", { reuse: warm.id, signatureHold: fifo });
      let knownSettled = false;
      void known.result.then(
        () => {
          knownSettled = true;
        },
        () => {
          knownSettled = true;
        },
      );
      await overlapObserved(() => observations.signatureBlocked === 1);
      expect(await overlapPhase(rpc("signatureCount"))).toBe(1);
      await overlapPhase(rpc("abort", { target: unknown.id }));
      const unknownResult = await overlapPhase(unknown.result);
      const idleBeforeRelease = await service.idle();
      const activeBeforeRelease = service.active();
      service.release({ keys: [keys[1]] });
      await control.advance();
      expect(knownSettled).toBe(false);
      expect(held()).toBe(true);
      release();
      const knownResult = await overlapPhase(known.result);
      const freshKnownResult = await overlapPhase(rpc("verify", { reuse: warm.id }));
      const lateUnknownResult = await overlapPhase(rpc("verify", { key: 1 }));
      const knownCurrent = await overlapPhase(rpc("current", { target: known.id }));
      const unknownCurrent = await overlapPhase(rpc("current", { target: unknown.id }));
      expect({
        unknownResult,
        idleBeforeRelease,
        activeBeforeRelease,
        knownResult,
        freshKnownResult,
        lateUnknownResult,
        knownCurrent,
        unknownCurrent,
        calls: service.calls(),
      }).toEqual({
        unknownResult: false,
        idleBeforeRelease: true,
        activeBeforeRelease: 0,
        knownResult: true,
        freshKnownResult: true,
        lateUnknownResult: false,
        knownCurrent: true,
        unknownCurrent: false,
        calls: 2,
      });
    },
  );
});

test("refresh overlap releases 63 cancelled key waiters while the shared fetch survives", async () => {
  await setup(
    async ({ rpc, call, service, control, keys }) => {
      expect(await overlapPhase(rpc("verify"))).toBe(true);
      await control.advance({ monotonic: 30001 });
      const headers = control.counts.headers;
      service.set({ hold: "body" });
      const pending = Array.from({ length: 64 }, () => call("verify", { key: 1 }));
      let survivorSettled = false;
      void pending[63].result.then(
        () => {
          survivorSettled = true;
        },
        () => {
          survivorSettled = true;
        },
      );
      await overlapObserved(() => control.counts.headers === headers + 1);
      expect(await overlapPhase(rpc("verify")), "saturation denies a fresh known-key request").toBe(
        false,
      );
      await overlapPhase(
        Promise.all(pending.slice(0, 63).map(({ id }) => rpc("abort", { target: id }))),
      );
      const cancelled = await overlapPhase(
        Promise.all(pending.slice(0, 63).map(({ result }) => result)),
      );
      expect(cancelled.every((result) => result === false)).toBe(true);
      expect(
        await overlapPhase(rpc("verify")),
        "capacity recovers before the shared fetch completes",
      ).toBe(true);
      expect(survivorSettled).toBe(false);
      expect(service.active()).toBe(1);
      expect(service.calls()).toBe(2);
      service.release({ keys });
      expect(await overlapPhase(pending[63].result)).toBe(true);
      expect(await overlapPhase(rpc("current", { target: pending[63].id }))).toBe(true);
      expect(service.calls()).toBe(2);
    },
    { UV_THREADPOOL_SIZE: "1" },
  );
});

test("copies identity, verifies real signatures, and does not cache authorization", async () => {
  await setup(async ({ rpc, service }) => {
    await rpc("mutate");
    expect(await rpc("verify")).toBe(true);
    expect(await rpc("verify", { key: 1 })).toBe(false);
    expect(await rpc("verify", { claims: { email: "other@example.test" } })).toBe(false);
    expect(await rpc("verify")).toBe(true);
    expect(service.calls()).toBe(1);
  });
});

test("real four-second deadline includes queued native signature work and frees capacity", async () => {
  const directory = mkdtempSync(join(tmpdir(), "administrative-signature-"));
  const fifo = join(directory, "signature.fifo");
  let release;
  let fallback;
  try {
    execFileSync("mkfifo", [fifo], { timeout: 1000 });
    await setup(
      async ({ rpc, call, observations, service }) => {
        const warm = call("verify");
        expect(await warm.result).toBe(true);
        await rpc("observeSignatures");
        const start = performance.now();
        // The parent always releases the native worker even on a regression;
        // this does not change the source fixture's 7500ms watchdog.
        fallback = setTimeout(() => {
          release = openSync(fifo, constants.O_RDWR | constants.O_NONBLOCK);
        }, 5500);
        const pending = call("verify", { signatureHold: fifo, reuse: warm.id });
        const others = Array.from({ length: 63 }, () => call("verify", { reuse: warm.id }));
        expect(await pending.result).toBe(false);
        expect(observations.signatureBlocked).toBe(1);
        expect(
          (await Promise.all(others.map((item) => item.result))).every((v) => v === false),
        ).toBe(true);
        expect(await rpc("verify", { reuse: warm.id })).toBe(false);
        expect(await rpc("signatureCount")).toBe(64);
        expect(performance.now() - start).toBeGreaterThanOrEqual(3800);
        expect(performance.now() - start).toBeLessThan(4600);
        clearTimeout(fallback);
        release = openSync(fifo, constants.O_RDWR | constants.O_NONBLOCK);
        await new Promise((done) => setTimeout(done, 100));
        expect(await rpc("verify")).toBe(true);
        expect(await rpc("current", { target: pending.id })).toBe(false);
        expect(service.calls()).toBe(1);
      },
      { UV_THREADPOOL_SIZE: "1" },
    );
  } finally {
    clearTimeout(fallback);
    if (release !== undefined) closeSync(release);
    rmSync(directory, { recursive: true, force: true });
  }
}, 10000);

test("malformed and already aborted requests do not fetch", async () => {
  await setup(async ({ rpc, service }) => {
    expect(await rpc("verify", { malformed: true })).toBe(false);
    expect(await rpc("verify", { aborted: true })).toBe(false);
    expect(service.calls()).toBe(0);
  });
});

test("canonical issuer rejects alternate endpoints without retrieval", async () => {
  await setup(async ({ rpc, service }) => {
    for (const issuer of [
      "http://fictional-team.cloudflareaccess.com",
      "https://a.b.cloudflareaccess.com",
      "https://A.cloudflareaccess.com",
      "https://-a.cloudflareaccess.com",
      "https://a-.cloudflareaccess.com",
      `https://${"a".repeat(64)}.cloudflareaccess.com`,
      "https://a.cloudflareaccess.com/",
      "https://a.cloudflareaccess.com:443",
      "https://a.cloudflareaccess.com?x",
      "https://a.cloudflareaccess.com#x",
      "https://user@a.cloudflareaccess.com",
      "https://a.cloudflareaccess.com\\",
      "https://a.cloudflareaccess.com\n",
    ]) {
      expect(await rpc("issuer", { issuer })).toBe(true);
    }
    expect(service.calls()).toBe(0);
  });
});

test("cooldown, failed refresh, known signatures, and atomic removal", async () => {
  await setup(async ({ rpc, call, service, control, keys }) => {
    const first = call("verify");
    expect(await first.result).toBe(true);
    expect(await rpc("verify", { key: 1 })).toBe(false);
    expect(service.calls()).toBe(1);
    await control.advance({ monotonic: 30001 });
    service.set({ status: 503 });
    expect(await rpc("verify", { key: 1 })).toBe(false);
    expect(await rpc("verify")).toBe(true);
    expect(await rpc("verify", { key: 1, header: { kid: keys[0].kid } })).toBe(false);
    expect(service.calls()).toBe(2);
    await control.advance({ monotonic: 30001 });
    const retained = call("verify");
    expect(await retained.result).toBe(true);
    service.set({ keys: [keys[1]] });
    expect(await rpc("verify", { key: 1 })).toBe(true);
    expect(await rpc("current", { target: retained.id })).toBe(false);
    expect(await rpc("current", { target: first.id })).toBe(false);
    expect(await rpc("verify")).toBe(false);
    expect(service.calls()).toBe(3);
  });
});

test("successful validation starts TTL after transport and enforces freshness during signature", async () => {
  await setup(async ({ rpc, call, service, control, keys }) => {
    service.set({ hold: "body" });
    const first = call("verify");
    await new Promise((done) => service.events.once("request", done));
    await control.advance({ monotonic: 1000 });
    service.release({ keys: [keys[0]] });
    expect(await first.result).toBe(true);
    await control.advance({ monotonic: 299001 });
    expect(await rpc("verify")).toBe(true);
    expect(service.calls()).toBe(1);
    const current = call("verify");
    expect(await current.result).toBe(true);
    expect(await rpc("verify", { signatureAdvance: { monotonic: 1001 } })).toBe(false);
    expect(await rpc("current", { target: current.id })).toBe(false);
    service.set({ keys: [keys[0]] });
    expect(await rpc("verify")).toBe(true);
    expect(service.calls()).toBe(2);
  });
});

test("refresh cooldown starts before a held failed response", async () => {
  await setup(async ({ rpc, call, service, control, keys }) => {
    service.set({ hold: "body" });
    const pending = call("verify");
    await new Promise((done) => service.events.once("request", done));
    await control.advance({ monotonic: 2000 });
    service.release({ keys: [] });
    expect(await pending.result).toBe(false);
    await control.advance({ monotonic: 28001 });
    service.set({ keys: [keys[0]] });
    expect(await rpc("verify")).toBe(true);
    expect(service.calls()).toBe(2);
  });
});

test("unknown rotation coalesces while fresh known keys remain independently usable", async () => {
  await setup(async ({ rpc, call, service, control, keys }) => {
    expect(await rpc("verify")).toBe(true);
    await control.advance({ monotonic: 30001 });
    service.set({ hold: "body" });
    const pending = Array.from({ length: 10 }, () => call("verify", { key: 1 }));
    await new Promise((done) => service.events.once("request", done));
    expect(await rpc("verify")).toBe(true);
    expect(await rpc("verify", { key: 1, header: { kid: keys[0].kid } })).toBe(false);
    service.release({ keys });
    expect((await Promise.all(pending.map((item) => item.result))).every(Boolean)).toBe(true);
    expect(await rpc("verify")).toBe(true);
    expect(await rpc("verify", { key: 1 })).toBe(true);
    expect(service.calls()).toBe(2);
  });
});

test("expired keys fail closed and failed refresh does not extend freshness", async () => {
  await setup(async ({ rpc, service, control }) => {
    expect(await rpc("verify")).toBe(true);
    await control.advance({ monotonic: 299000 });
    expect(await rpc("verify")).toBe(true);
    expect(service.calls()).toBe(1);
    await control.advance({ monotonic: 1001 });
    service.set({ status: 500 });
    expect(await rpc("verify")).toBe(false);
    expect(await rpc("verify")).toBe(false);
    expect(service.calls()).toBe(2);
  });
});

test.each(["headers", "body"])(
  "shared %s fetch isolates cancellation and enforces 64 slots",
  async (hold) => {
    await setup(async ({ rpc, call, service, keys }) => {
      service.set({ hold });
      const arrived = new Promise((resolveRequest) =>
        service.events.once("request", resolveRequest),
      );
      const pending = Array.from({ length: 64 }, () => call("verify"));
      expect(await rpc("verify")).toBe(false);
      await rpc("abort", { target: pending[0].id });
      expect(await pending[0].result).toBe(false);
      await arrived;
      service.release({ keys: [keys[0]] });
      expect((await Promise.all(pending.slice(1).map((item) => item.result))).every((v) => v)).toBe(
        true,
      );
      expect(service.calls()).toBe(1);
    });
  },
);

test.each(["timeout", "shutdown"])(
  "blocked native DNS child is killed and reaped on %s",
  async (mode) => {
    const directory = mkdtempSync(join(tmpdir(), "administrative-dns-"));
    const release = join(directory, "release");
    const preload = join(directory, "getaddrinfo.so");
    const records = join(directory, "records.jsonl");
    let pids = [];
    try {
      const cc = spawnSync(
        "cc",
        [
          "-shared",
          "-fPIC",
          "-Wall",
          "-Wextra",
          "-Werror",
          "-o",
          preload,
          resolve("tests/fixtures/administrative-getaddrinfo.c"),
        ],
        { timeout: 3000, stdio: "pipe" },
      );
      expect(cc.status).toBe(0);
      writeFileSync(records, "");
      await setup(
        async ({ call, rpc, service, control, observations, keys }) => {
          const start = performance.now();
          const pending = call("verify");
          for (let i = 0; i < 100 && !readFileSync(records, "utf8").trim(); i++)
            await new Promise((done) => setTimeout(done, 10));
          const entries = readFileSync(records, "utf8")
            .trim()
            .split("\n")
            .filter(Boolean)
            .map((line) => JSON.parse(line));
          expect(entries.length).toBe(1);
          expect(entries.every((entry) => entry.getaddrinfo === true)).toBe(true);
          pids = entries.map((entry) => entry.pid);
          expect(pids.length).toBe(1);
          expect(pids.every((pid) => Number.isInteger(pid) && pid !== process.pid)).toBe(true);
          if (mode === "shutdown") await rpc("shutdown");
          expect(await pending.result).toBe(false);
          for (const pid of pids) {
            let alive = true;
            for (let i = 0; i < 100 && alive; i++) {
              try {
                process.kill(pid, 0);
                await new Promise((done) => setTimeout(done, 10));
              } catch (error) {
                expect(error.code === "ESRCH").toBe(true);
                alive = false;
              }
            }
            expect(alive).toBe(false);
          }
          const elapsed = performance.now() - start;
          expect(elapsed).toBeLessThan(4000);
          if (mode === "timeout") expect(elapsed).toBeGreaterThanOrEqual(2800);
          expect(observations.helper).toBe(1);
          expect(control.counts.dns).toBe(1);
          expect(control.counts.headers).toBe(0);
          expect(control.counts.egress).toBe(0);
          expect(service.calls()).toBe(0);
          expect(service.active()).toBe(0);
          // DNS denial needs a real signed assertion, but no rotation signer.
          expect(keys.length).toBe(1);
        },
        {
          ADMIN_TEST_NATIVE_DNS: "1",
          ADMIN_TEST_INTERPOSER: preload,
          ADMIN_TEST_RELEASE: release,
          ADMIN_TEST_RECORDS: records,
        },
      );
    } finally {
      // Release a still-owned native hold; never signal a stale recorded PID.
      writeFileSync(release, "");
      for (const pid of pids) {
        for (let i = 0; i < 100; i++) {
          try {
            process.kill(pid, 0);
          } catch {
            break;
          }
          await new Promise((done) => setTimeout(done, 10));
        }
      }
      rmSync(directory, { recursive: true, force: true });
    }
  },
);

test("failed cold refresh respects cooldown measured from attempt start", async () => {
  await setup(async ({ rpc, service, control, keys }) => {
    service.set({ status: 503 });
    expect(await rpc("verify")).toBe(false);
    service.set({ keys: [keys[0]] });
    await control.advance({ monotonic: 29000 });
    expect(await rpc("verify")).toBe(false);
    expect(service.calls()).toBe(1);
    await control.advance({ monotonic: 1001 });
    expect(await rpc("verify")).toBe(true);
    expect(service.calls()).toBe(2);
  });
});

test.each([{ monotonic: 4000 }, { wall: 3600001 }])(
  "final synchronous check invalidates completed authorization %j",
  async (advance) => {
    await setup(async ({ rpc, call, control }) => {
      const first = call("verify");
      expect(await first.result).toBe(true);
      await control.advance(advance);
      expect(await rpc("current", { target: first.id })).toBe(false);
    });
  },
);

test("expiry while keys are pending denies without retaining authorization", async () => {
  await setup(async ({ rpc, call, service, control, keys }) => {
    service.set({ hold: "body" });
    const pending = call("verify");
    await new Promise((done) => service.events.once("request", done));
    await control.advance({ wall: 3600001 });
    service.release({ keys: [keys[0]] });
    expect(await pending.result).toBe(false);
    expect(await rpc("verify")).toBe(true);
    expect(service.calls()).toBe(1);
  });
});

test("all disconnected waiters cancel transport and cannot overwrite a later cache", async () => {
  await setup(async ({ rpc, call, service, control, keys }) => {
    service.set({ hold: "body" });
    const pending = call("verify");
    await new Promise((done) => service.events.once("request", done));
    await rpc("abort", { target: pending.id });
    expect(await pending.result).toBe(false);
    expect(await service.idle()).toBe(true);
    await control.advance({ monotonic: 30001 });
    service.set({ keys: [keys[1]] });
    expect(await rpc("verify", { key: 1 })).toBe(true);
    service.release({ keys: [keys[0]] });
    expect(await rpc("verify")).toBe(false);
    expect(await rpc("verify", { key: 1 })).toBe(true);
    expect(service.calls()).toBe(2);
  });
});

test("one aborted waiter leaves live shared waiters authorized", async () => {
  await setup(async ({ rpc, call, service, keys }) => {
    service.set({ hold: "body" });
    const first = call("verify");
    const second = call("verify");
    await new Promise((resolveRequest) => service.events.once("request", resolveRequest));
    await rpc("abort", { target: first.id });
    service.release({ keys: [keys[0]] });
    expect(await first.result).toBe(false);
    expect(await second.result).toBe(true);
    expect(service.calls()).toBe(1);
  });
});

test.each(["headers", "body"])("real total fetch deadline cancels %s", async (hold) => {
  await setup(async ({ rpc, service }) => {
    service.set({ hold });
    const start = performance.now();
    expect(await rpc("verify")).toBe(false);
    expect(performance.now() - start).toBeGreaterThanOrEqual(2800);
    expect(performance.now() - start).toBeLessThan(4000);
    expect(service.calls()).toBe(1);
    expect(await service.idle()).toBe(true);
  });
});

test.each(["headers", "body"])("shutdown cancels %s and permanently denies", async (hold) => {
  await setup(async ({ rpc, call, service }) => {
    service.set({ hold });
    const first = call("verify");
    await new Promise((resolveRequest) => service.events.once("request", resolveRequest));
    await rpc("shutdown");
    expect(await first.result).toBe(false);
    expect(await rpc("verify")).toBe(false);
    expect(await service.idle()).toBe(true);
  });
});

test("monotonic late fetch cannot populate cache", async () => {
  await setup(async ({ rpc, call, service, control, keys }) => {
    service.set({ hold: "body" });
    const first = call("verify");
    await new Promise((resolveRequest) => service.events.once("request", resolveRequest));
    await control.advance({ monotonic: 3001 });
    service.release({ keys: [keys[0]] });
    expect(await first.result).toBe(false);
    expect(await rpc("verify")).toBe(false);
    expect(service.calls()).toBe(1);
  });
});

test.each([{ monotonic: 4001 }, { wall: 3600001 }])(
  "late real signature denies after clock advance %j",
  async (signatureAdvance) => {
    await setup(async ({ rpc }) => {
      expect(await rpc("verify")).toBe(true);
      expect(await rpc("verify", { signatureAdvance })).toBe(false);
    });
  },
);

test("final synchronous check observes abort and shutdown", async () => {
  await setup(async ({ rpc, call }) => {
    const first = call("verify");
    expect(await first.result).toBe(true);
    await rpc("abort", { target: first.id });
    expect(await rpc("current", { target: first.id })).toBe(false);
    const second = call("verify");
    expect(await second.result).toBe(true);
    await rpc("shutdown");
    expect(await rpc("current", { target: second.id })).toBe(false);
  });
});

test.each([
  "empty",
  "too many",
  "duplicate",
  "private",
  "weak",
  "unused malformed",
  "unused exponent equals modulus",
  "unused exponent exceeds modulus",
  "bad alg",
  "bad use",
  "bad ops",
  "duplicate ops",
  "noncanonical modulus",
  "noncanonical exponent",
  "malformed JSON",
  "array",
  "redirect",
  "status",
  "disconnect",
  "oversized",
  "upgrade",
  "duplicate JSON",
  "duplicate key member",
  "empty ops",
  "mixed ops",
  "missing kid",
  "blank kid",
  "long kid",
  "wrong type",
  "null key",
  "even exponent",
  "zero exponent",
  "even modulus",
  "2047 bits",
  "private prime",
  "private CRT",
  "private other primes",
  "wrong keys type",
])("rejects full set or transport failure: %s", async (kind) => {
  await setup(async ({ rpc, service, keys }) => {
    const key = keys[0];
    const behaviors = {
      empty: { keys: [] },
      "too many": {
        keys: [key, ...Array.from({ length: 16 }, (_, i) => ({ ...keys[1], kid: String(i) }))],
      },
      duplicate: { keys: [key, key] },
      private: { keys: [{ ...key, d: "AQAB" }] },
      weak: { keys: [{ ...key, n: "AQAB" }] },
      "unused malformed": { keys: [key, { ...keys[1], e: "AA" }] },
      "unused exponent equals modulus": { keys: [key, { ...keys[1], e: keys[1].n }] },
      "unused exponent exceeds modulus": {
        keys: [
          key,
          {
            ...keys[1],
            e: Buffer.concat([Buffer.from([1]), Buffer.from(keys[1].n, "base64url")]).toString(
              "base64url",
            ),
          },
        ],
      },
      "bad alg": { keys: [{ ...key, alg: "RS512" }] },
      "bad use": { keys: [{ ...key, use: "enc" }] },
      "bad ops": { keys: [{ ...key, key_ops: ["sign"] }] },
      "duplicate ops": { keys: [{ ...key, key_ops: ["verify", "verify"] }] },
      "noncanonical modulus": { keys: [{ ...key, n: key.n + "=" }] },
      "noncanonical exponent": { keys: [{ ...key, e: "AAEAAQ" }] },
      "malformed JSON": { body: "{" },
      array: { body: "[]" },
      redirect: { status: 302, headers: { Location: "https://other.example.test/keys" } },
      status: { status: 503 },
      disconnect: { disconnect: true },
      oversized: {
        chunks: [
          JSON.stringify({ keys: [key] }),
          " ".repeat(65537 - JSON.stringify({ keys: [key] }).length),
        ],
      },
      upgrade: { status: 101, headers: { Connection: "Upgrade", Upgrade: "fictional" } },
      "duplicate JSON": { body: `{"keys":[],"keys":${JSON.stringify([key])}}` },
      "duplicate key member": {
        body: `{"keys":[${JSON.stringify(key).replace('"kty":"RSA"', '"kty":"EC","kty":"RSA"')}]}`,
      },
      "empty ops": { keys: [{ ...key, key_ops: [] }] },
      "mixed ops": { keys: [{ ...key, key_ops: ["verify", "encrypt"] }] },
      "missing kid": { keys: [{ ...key, kid: undefined }] },
      "blank kid": { keys: [{ ...key, kid: " " }] },
      "long kid": { keys: [{ ...key, kid: "a".repeat(129) }] },
      "wrong type": { keys: [{ ...key, kty: "EC" }] },
      "null key": { keys: [key, null] },
      "even exponent": { keys: [{ ...key, e: "Ag" }] },
      "zero exponent": { keys: [{ ...key, e: "AA" }] },
      "even modulus": {
        keys: [
          {
            ...key,
            n: Buffer.concat([
              Buffer.from(key.n, "base64url").subarray(0, -1),
              Buffer.from([2]),
            ]).toString("base64url"),
          },
        ],
      },
      "2047 bits": {
        keys: [
          {
            ...key,
            n: Buffer.concat([
              Buffer.from([64]),
              Buffer.from(key.n, "base64url").subarray(1),
            ]).toString("base64url"),
          },
        ],
      },
      "private prime": { keys: [{ ...key, p: "AQAB" }] },
      "private CRT": { keys: [{ ...key, qi: "AQAB" }] },
      "private other primes": { keys: [{ ...key, oth: [] }] },
      "wrong keys type": { body: '{"keys":{}}' },
    };
    service.set(behaviors[kind]);
    expect(await rpc("verify")).toBe(false);
    expect(await rpc("verify")).toBe(false);
    expect(service.calls()).toBe(1);
    expect(await service.idle()).toBe(true);
  });
});

test.each(["maximum keys", "maximum bytes"])(
  "accepts exact transport boundary: %s",
  async (kind) => {
    await setup(async ({ rpc, service, keys }) => {
      const body = JSON.stringify({
        keys:
          kind === "maximum keys"
            ? [
                keys[0],
                ...Array.from({ length: 15 }, (_, i) => ({ ...keys[1], kid: `fictional-${i}` })),
              ]
            : [keys[0]],
      });
      service.set({ body: kind === "maximum bytes" ? body.padEnd(65536, " ") : body });
      expect(await rpc("verify")).toBe(true);
      expect(service.calls()).toBe(1);
    });
  },
);

test("accepts optional signing metadata and ignored certificate fields", async () => {
  await setup(async ({ rpc, service, keys }) => {
    const { alg: _alg, use: _use, ...key } = keys[0];
    service.set({
      body: JSON.stringify({
        keys: [{ ...key, key_ops: ["verify"], public_cert: "ignored" }],
        public_certs: ["ignored"],
      }),
    });
    expect(await rpc("verify", { header: { jku: "https://other.example.test/keys" } })).toBe(true);
    expect(service.calls()).toBe(1);
  });
});

test("jose validates metadata on unused members before any set is cached", async () => {
  await setup(async ({ rpc, service, keys }) => {
    service.set({ keys: [keys[0], { ...keys[1], ext: "invalid" }] });
    expect(await rpc("verify")).toBe(false);
    expect(await rpc("verify")).toBe(false);
    expect(service.calls()).toBe(1);
  });
});

test("valid nonextractable public keys remain compatible with verification", async () => {
  await setup(async ({ rpc, service, keys }) => {
    service.set({ keys: [{ ...keys[0], ext: false }] });
    expect(await rpc("verify")).toBe(true);
    expect(service.calls()).toBe(1);
  });
});

test("the identical assertion is checked again after expiry with warm keys", async () => {
  await setup(async ({ rpc, call, control, service }) => {
    const first = call("verify");
    expect(await first.result).toBe(true);
    expect(await rpc("verify", { reuse: first.id })).toBe(true);
    await control.advance({ wall: 3600001 });
    expect(await rpc("verify", { reuse: first.id })).toBe(false);
    expect(await rpc("verify")).toBe(true);
    expect(service.calls()).toBe(1);
  });
});

test.each(["abort", "shutdown"])(
  "%s cancels queued real signature without waiting for native completion",
  async (mode) => {
    const directory = mkdtempSync(join(tmpdir(), "administrative-signature-"));
    const fifo = join(directory, "signature.fifo");
    let release;
    try {
      execFileSync("mkfifo", [fifo], { timeout: 1000 });
      await setup(
        async ({ rpc, call, observations }) => {
          expect(await rpc("verify")).toBe(true);
          const pending = call("verify", { signatureHold: fifo });
          for (let i = 0; i < 100 && !observations.signatureBlocked; i++)
            await new Promise((done) => setTimeout(done, 10));
          expect(observations.signatureBlocked).toBe(1);
          const start = performance.now();
          await rpc(mode, { target: pending.id });
          expect(await pending.result).toBe(false);
          expect(performance.now() - start).toBeLessThan(1000);
          release = openSync(fifo, constants.O_RDWR | constants.O_NONBLOCK);
          expect(await rpc("verify")).toBe(mode === "abort");
          expect(await rpc("current", { target: pending.id })).toBe(false);
        },
        { UV_THREADPOOL_SIZE: "1" },
      );
    } finally {
      if (release !== undefined) closeSync(release);
      rmSync(directory, { recursive: true, force: true });
    }
  },
);

test("known bad signature outside cooldown and without a flight never refreshes", async () => {
  await setup(async ({ rpc, service, control, keys }) => {
    expect(await rpc("verify")).toBe(true);
    await control.advance({ monotonic: 30001 });
    expect(await rpc("verify", { key: 1, header: { kid: keys[0].kid } })).toBe(false);
    expect(service.calls()).toBe(1);
    expect(await rpc("verify")).toBe(true);
  });
});

test("acknowledged DNS stall dispatches helper without a response or socket", async () => {
  await setup(async ({ rpc, call, control, service, observations }) => {
    await control.advance({ stallDns: true });
    let completed = false;
    const pending = call("verify");
    void pending.result.then(() => {
      completed = true;
    });
    for (let i = 0; i < 100 && !control.counts.dns; i++)
      await new Promise((done) => setTimeout(done, 10));
    await new Promise((done) => setTimeout(done, 100));
    expect(control.counts.dns).toBe(1);
    expect(observations.helper).toBe(1);
    expect(service.calls()).toBe(0);
    expect(service.active()).toBe(0);
    expect(completed).toBe(false);
    await rpc("shutdown");
    expect(await pending.result).toBe(false);
  });
});

test("aborted callers retain native signature slots until work settles", async () => {
  const directory = mkdtempSync(join(tmpdir(), "administrative-signature-"));
  const fifo = join(directory, "signature.fifo");
  let release;
  let fallback;
  try {
    execFileSync("mkfifo", [fifo], { timeout: 1000 });
    await setup(
      async ({ rpc, call, observations }) => {
        const warm = call("verify");
        expect(await warm.result, "verification recovers").toBe(true);
        await rpc("observeSignatures");
        fallback = setTimeout(() => {
          release ??= openSync(fifo, constants.O_RDWR | constants.O_NONBLOCK);
        }, 5500);
        const first = call("verify", { signatureHold: fifo, reuse: warm.id });
        for (let i = 0; i < 100 && !observations.signatureBlocked; i++)
          await new Promise((done) => setTimeout(done, 10));
        expect(observations.signatureBlocked, "native hold observed").toBe(1);
        const started = performance.now();
        await rpc("abort", { target: first.id });
        expect(await first.result).toBe(false);
        for (let i = 0; i < 80; i++) {
          const pending = call("verify", { reuse: warm.id });
          await rpc("abort", { target: pending.id });
          expect(await pending.result).toBe(false);
        }
        expect(performance.now() - started, "prompt caller cancellation").toBeLessThan(1500);
        expect(await rpc("signatureCount"), "native signature count bounded").toBe(64);
        release ??= openSync(fifo, constants.O_RDWR | constants.O_NONBLOCK);
        clearTimeout(fallback);
        await new Promise((done) => setTimeout(done, 100));
        expect(await rpc("verify"), "verification recovers").toBe(true);
      },
      { UV_THREADPOOL_SIZE: "1" },
    );
  } finally {
    clearTimeout(fallback);
    release ??= openSync(fifo, constants.O_RDWR | constants.O_NONBLOCK);
    closeSync(release);
    rmSync(directory, { recursive: true, force: true });
  }
});
