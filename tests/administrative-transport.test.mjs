import { test, expect } from "vite-plus/test";
import { resolve } from "node:path";
import { once } from "node:events";
import { launch, stop } from "./source-fixture.mjs";
import { controller, keyService, transportEnvironment } from "./fixtures/administrative-jwks.mjs";

test("existing preload clients retain fixed routing, strict denial and real timers", async () => {
  const service = await keyService([]);
  const child = launch(
    resolve("tests/fixtures/administrative-selfcheck.mjs"),
    [],
    transportEnvironment(service),
  );
  const call = (action) => {
    const pending = new Promise((done) => {
      const listener = (message) => {
        if (!message.selfcheck) return;
        child.child.removeListener("message", listener);
        done(message);
      };
      child.child.on("message", listener);
    });
    child.child.send({ administrative: "selfcheck", action });
    return pending;
  };
  try {
    await once(child.child, "message");
    expect((await call("route")).valid).toBe(true);
    expect((await call("deny")).valid).toBe(true);
    expect((await call("timer")).valid).toBe(true);
    expect(service.calls()).toBe(2);
    service.set({
      status: 302,
      body: "",
      headers: { Location: "https://other.example.test/keys" },
    });
    expect((await call("redirect")).valid).toBe(true);
    expect(service.calls()).toBe(5);
    child.child.send({ administrative: "selfcheck", action: "exit" });
    const ended = await child.done;
    expect(ended.code).toBe(0);
    expect(ended.stdout.length + ended.stderr.length).toBe(0);
    expect(await service.idle()).toBe(true);
  } finally {
    await stop(child);
    await service.close();
  }
});

test.each(["parent", "child"])(
  "%s isolation denies arbitrary DNS, sockets, endpoints and helper programs",
  async (mode) => {
    const service = await keyService([]);
    const child = launch(
      resolve("tests/fixtures/administrative-isolation-runner.mjs"),
      [mode],
      mode === "parent"
        ? transportEnvironment(service)
        : { NODE_OPTIONS: `--require=${resolve("tests/fixtures/administrative-dns.cjs")}` },
    );
    const control = controller(child);
    try {
      const result = await new Promise((done) =>
        child.child.on("message", (message) => {
          if (message.isolation) done(message);
        }),
      );
      expect(result.denied).toBe(10);
      if (mode === "parent") {
        expect(result.deniedLookup).toBe(true);
        expect(result.deniedMultiple).toBe(true);
        expect(result.copiedAddress).toBe(true);
        expect(control.counts.egress).toBe(12);
      }
      const ended = await child.done;
      expect(ended.code).toBe(0);
      expect(ended.stdout.length + ended.stderr.length).toBe(0);
      expect(service.calls()).toBe(mode === "parent" ? 1 : 0);
      expect(await service.idle()).toBe(true);
    } finally {
      control.close();
      await stop(child);
      await service.close();
    }
  },
);

test.each(["dns", "headers", "body"])(
  "existing preload deadline remains real during %s clock advances",
  async (phase) => {
    const service = await keyService([]);
    service.set({ hold: phase === "dns" ? "headers" : phase });
    const child = launch(
      resolve("tests/fixtures/administrative-selfcheck.mjs"),
      [],
      transportEnvironment(service),
    );
    const control = controller(child);
    try {
      await once(child.child, "message");
      await control.advance({ stallDns: phase === "dns" });
      const arrived = once(control.events, phase === "body" ? "headers" : "dns");
      const response = new Promise((done) => {
        child.child.on("message", (message) => {
          if (message.selfcheck) done(message);
        });
      });
      child.child.send({ administrative: "selfcheck", action: "deadline" });
      await arrived;
      await control.advance({ wall: 300001, monotonic: 300001 });
      expect((await response).valid).toBe(true);
      expect(service.calls()).toBe(phase === "dns" ? 0 : 1);
      expect(control.counts.egress).toBe(0);
      expect(await service.idle()).toBe(true);
      child.child.send({ administrative: "selfcheck", action: "exit" });
      const ended = await child.done;
      expect(ended.code).toBe(0);
      expect(ended.stdout.length + ended.stderr.length).toBe(0);
    } finally {
      control.close();
      await stop(child);
      await service.close();
    }
  },
);
