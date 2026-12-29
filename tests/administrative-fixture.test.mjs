import { test, expect } from "vite-plus/test";
import { withAdministration } from "./fixtures/administrative-scenarios.mjs";
import { verify } from "node:crypto";
import { existsSync, readdirSync, rmSync, readFileSync, lstatSync, realpathSync } from "node:fs";
import { resolve, join } from "node:path";
import { once } from "node:events";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { fixture, launch, stop, ready } from "./source-fixture.mjs";
import { settings, signer, exclusivePort, rawRequest } from "./fixtures/administrative-http.mjs";
import { controller, keyService, transportEnvironment } from "./fixtures/administrative-jwks.mjs";

async function selfcheck(child, action) {
  const response = new Promise((resolveResponse) => {
    const listener = (message) => {
      if (message.selfcheck) {
        child.child.removeListener("message", listener);
        resolveResponse(message);
      }
    };
    child.child.on("message", listener);
  });
  child.child.send({ administrative: "selfcheck", action });
  return response;
}
test("source fixture launches workspace TypeScript without copied packages or output", async () => {
  await exclusivePort();
  const source = fixture("gateway");
  const service = await keyService([]);
  const child = launch(source.entry, [], transportEnvironment(service));
  try {
    expect(readdirSync(source.dir)).toEqual(["index.ts"]);
    expect(lstatSync(source.entry).isSymbolicLink()).toBe(true);
    expect(realpathSync(source.entry)).toBe(resolve("tests/fixtures/gateway-source-launcher.ts"));
    expect(existsSync(join(source.dir, "node_modules"))).toBe(false);
    expect(existsSync(join(source.dir, "dist"))).toBe(false);
    await ready(child);
    child.child.kill("SIGTERM");
    const result = await child.done;
    expect(result.code).toBe(0);
    expect(result.signal).toBe(null);
    expect(result.stderr).toBe("");
    expect(service.calls()).toBe(0);
  } finally {
    await stop(child);
    await service.close();
    rmSync(source.dir, { recursive: true, force: true });
  }
});

test("workspace jose resolves exactly and verifies real signatures", async () => {
  const installed = realpathSync("apps/gateway/node_modules/jose");
  const entry = createRequire(resolve("apps/gateway/src/index.ts")).resolve("jose");
  expect(realpathSync(entry).startsWith(installed + "/")).toBe(true);
  const manifest = JSON.parse(readFileSync(join(installed, "package.json"), "utf8"));
  expect(manifest.version).toBe("6.3.1");
  expect(manifest.type).toBe("module");
  expect(manifest.license).toBe("MIT");
  for (const field of ["dependencies", "optionalDependencies", "peerDependencies"])
    expect(manifest[field]).toBeUndefined();
  const { importJWK, jwtVerify } = await import(pathToFileURL(entry).href);
  const config = settings();
  const key = signer(config);
  const publicKey = await importJWK(key.jwk, "RS256");
  const result = await jwtVerify(key.assertion(), publicKey, {
    algorithms: ["RS256"],
    issuer: config.GATEWAY_ACCESS_ISSUER,
    audience: config.GATEWAY_ACCESS_AUD,
  });
  expect(result.payload.email).toBe(config.GATEWAY_ADMIN_EMAIL);
  await expect(
    jwtVerify(signer(config).assertion(), publicKey, { algorithms: ["RS256"] }),
  ).rejects.toThrow();
});

test("ephemeral assertions have real valid signatures and altered signatures fail", () => {
  const key = signer(settings());
  const parts = key.assertion().split(".");
  const payload = Buffer.from(parts.slice(0, 2).join("."));
  const signature = Buffer.from(parts[2], "base64url");
  expect(verify("RSA-SHA256", payload, key.publicKey, signature)).toBe(true);
  signature[0] ^= 1;
  expect(verify("RSA-SHA256", payload, key.publicKey, signature)).toBe(false);
});

test("preload routes exact HTTPS GET and fetch locally and rejects other egress", async () => {
  const service = await keyService([]);
  const child = launch(
    resolve("tests/fixtures/administrative-selfcheck.mjs"),
    [],
    transportEnvironment(service),
  );
  const control = controller(child);
  try {
    await once(child.child, "message");
    expect((await selfcheck(child, "route")).valid).toBe(true);
    expect(service.calls()).toBe(2);
    expect(control.counts.cert).toBe(2);
    expect(control.counts.dns).toBe(2);
    expect(control.counts.egress).toBe(0);
    const result = await selfcheck(child, "deny");
    expect(result.valid).toBe(true);
    expect(result.denied).toBe(10);
    expect(control.counts.egress).toBe(10);
    expect(service.calls()).toBe(2);
  } finally {
    control.close();
    await stop(child);
    await service.close();
  }
});

test("acknowledged wall and monotonic advances preserve real timer scheduling", async () => {
  const service = await keyService([]);
  const child = launch(
    resolve("tests/fixtures/administrative-selfcheck.mjs"),
    [],
    transportEnvironment(service),
  );
  const control = controller(child);
  try {
    await once(child.child, "message");
    const before = await control.advance();
    const elapsed = performance.now();
    const timer = selfcheck(child, "timer");
    const after = await control.advance({ wall: 300001, monotonic: 300001 });
    expect(after.wall - before.wall).toBeGreaterThanOrEqual(300001);
    expect(after.date - before.date).toBeGreaterThanOrEqual(300001);
    expect(after.monotonic - before.monotonic).toBeGreaterThanOrEqual(300001);
    expect(Number(BigInt(after.bigint) - BigInt(before.bigint)) / 1e6).toBeGreaterThanOrEqual(
      300001,
    );
    expect(after.hrtime[0] - before.hrtime[0]).toBeGreaterThanOrEqual(300);
    const boundary = await control.advance({ wall: 30001, monotonic: 30001 });
    expect(boundary.monotonic - after.monotonic).toBeGreaterThanOrEqual(30001);
    expect((await timer).valid).toBe(true);
    expect(performance.now() - elapsed).toBeLessThan(1000);
  } finally {
    control.close();
    await stop(child);
    await service.close();
  }
});

test.each(["headers", "body"])(
  "held HTTP %s releases only after an acknowledged clock advance",
  async (phase) => {
    const service = await keyService([]);
    service.set({ hold: phase });
    const child = launch(
      resolve("tests/fixtures/administrative-selfcheck.mjs"),
      [],
      transportEnvironment(service),
    );
    const control = controller(child);
    try {
      await once(child.child, "message");
      const arrived =
        phase === "body" ? once(control.events, "headers") : once(service.events, "request");
      const result = selfcheck(child, "route");
      await arrived;
      await control.advance({ wall: 300001, monotonic: 300001 });
      service.set({ keys: [] });
      service.release();
      expect((await result).valid).toBe(true);
      expect(service.calls()).toBe(2);
      expect(control.counts.egress).toBe(0);
    } finally {
      control.close();
      await stop(child);
      await service.close();
    }
  },
);

test.each(["dns", "headers", "body"])(
  "transport deadline stays real across clock advances during %s",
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
      const arrived =
        phase === "headers"
          ? once(service.events, "request")
          : once(control.events, phase === "body" ? "headers" : "dns");
      // Install both response listeners before sending commands: the 100 ms
      // result may arrive while the parent is awaiting the arm/clock IPC ack.
      const armed = new Promise((resolveArmed) => {
        const listener = (message) => {
          if (message.deadlineArmed === true) {
            child.child.removeListener("message", listener);
            resolveArmed();
          }
        };
        child.child.on("message", listener);
      });
      const result = selfcheck(child, "deadline");
      await arrived;
      child.child.send({ administrative: "selfcheck", action: "arm-deadline" });
      await armed;
      await control.advance({ wall: 300001, monotonic: 300001 });
      expect((await result).valid).toBe(true);
      expect(service.calls()).toBe(phase === "dns" ? 0 : 1);
      expect(control.counts.egress).toBe(0);
      expect(await service.idle()).toBe(true);
    } finally {
      control.close();
      await stop(child);
      await service.close();
    }
  },
);

test("reusable scenarios launch a supplied entry without rewriting it", async () => {
  const source = fixture("gateway");
  const before = readFileSync(source.entry);
  try {
    await withAdministration(
      async (gateway) => {
        const response = await rawRequest("/healthz", { headers: [["Host", "localhost"]] });
        expect(response.status).toBe(200);
        expect(response.body === "ok").toBe(true);
        await gateway.control.advance();
        expect(gateway.control.counts.incoming).toBeGreaterThanOrEqual(2);
      },
      { entry: source.entry },
    );
    expect(readFileSync(source.entry).equals(before)).toBe(true);
  } finally {
    rmSync(source.dir, { recursive: true, force: true });
  }
});

test("fetch redirect policies preserve manual handling and expose attempted following", async () => {
  const service = await keyService([]);
  service.set({ status: 302, body: "", headers: { Location: "https://other.example.test/keys" } });
  const child = launch(
    resolve("tests/fixtures/administrative-selfcheck.mjs"),
    [],
    transportEnvironment(service),
  );
  const control = controller(child);
  try {
    await once(child.child, "message");
    expect((await selfcheck(child, "redirect")).valid).toBe(true);
    expect(service.calls()).toBe(3);
    expect(control.counts.egress).toBe(1);
    expect(await service.idle()).toBe(true);
  } finally {
    control.close();
    await stop(child);
    await service.close();
  }
});

test("total transport deadline includes stalled DNS before phase control", async () => {
  const service = await keyService([]);
  const child = launch(
    resolve("tests/fixtures/administrative-selfcheck.mjs"),
    [],
    transportEnvironment(service),
  );
  const control = controller(child);
  try {
    await once(child.child, "message");
    await control.advance({ stallDns: true });
    expect((await selfcheck(child, "deadline-total")).valid).toBe(true);
    expect(service.calls()).toBe(0);
    expect(control.counts.egress).toBe(0);
    expect(await service.idle()).toBe(true);
  } finally {
    control.close();
    await stop(child);
    await service.close();
  }
});
