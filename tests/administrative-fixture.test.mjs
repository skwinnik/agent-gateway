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
test("source fixture copies modules and jose without workspace generated output", async () => {
  await exclusivePort();
  const source = fixture("gateway");
  const service = await keyService([]);
  const child = launch(source.entry, [], transportEnvironment(service));
  try {
    expect(readdirSync(join(source.dir, "node_modules/@agent-gateway")).sort()).toEqual([
      "admin-ui",
      "gateway-probes",
      "process-storage",
    ]);
    expect(existsSync(join(source.dir, "dist"))).toBe(false);
    for (const name of ["admin-ui", "gateway-probes", "process-storage"])
      expect(existsSync(join(source.dir, "node_modules/@agent-gateway", name, "dist"))).toBe(false);
    function compareAdminUi(directory = "") {
      const original = join("packages/admin-ui/src", directory);
      const copied = join(source.dir, "node_modules/@agent-gateway/admin-ui/src", directory);
      expect(lstatSync(copied).isDirectory()).toBe(true);
      expect(readdirSync(copied).sort()).toEqual(readdirSync(original).sort());
      for (const name of readdirSync(original)) {
        if (lstatSync(join(original, name)).isDirectory()) compareAdminUi(join(directory, name));
        else {
          expect(lstatSync(join(copied, name)).isFile()).toBe(true);
          expect(readFileSync(join(copied, name)).equals(readFileSync(join(original, name)))).toBe(
            true,
          );
        }
      }
    }
    compareAdminUi();
    expect(existsSync(join(source.dir, "node_modules/jose"))).toBe(true);
    for (const name of readdirSync("apps/gateway/src"))
      expect(existsSync(join(source.dir, name))).toBe(true);
    await ready(child);
    child.child.kill("SIGTERM");
    const result = await child.done;
    expect(result.code).toBe(0);
    expect(result.signal === null).toBe(true);
    expect(result.stderr.length).toBe(0);
    expect(service.calls()).toBe(0);
  } finally {
    await stop(child);
    await service.close();
    rmSync(source.dir, { recursive: true, force: true });
  }
});

test("isolated fixture imports the exact installed jose and verifies real signatures", async () => {
  const source = fixture("gateway");
  try {
    const copied = join(source.dir, "node_modules/jose");
    expect(existsSync(copied)).toBe(true);
    const installed = realpathSync("apps/gateway/node_modules/jose");
    function compare(directory = "") {
      expect(readdirSync(join(copied, directory)).sort()).toEqual(
        readdirSync(join(installed, directory)).sort(),
      );
      for (const name of readdirSync(join(installed, directory))) {
        const relative = join(directory, name);
        const info = lstatSync(join(copied, relative));
        expect(info.isSymbolicLink()).toBe(false);
        if (info.isDirectory()) compare(relative);
        else
          expect(
            readFileSync(join(copied, relative)).equals(readFileSync(join(installed, relative))),
          ).toBe(true);
      }
    }
    compare();
    const manifest = JSON.parse(readFileSync(join(copied, "package.json"), "utf8"));
    expect(manifest.version).toBe("6.3.1");
    expect(manifest.type).toBe("module");
    expect(manifest.license).toBe("MIT");
    for (const field of ["dependencies", "optionalDependencies", "peerDependencies"])
      expect(manifest[field]).toBeUndefined();
    const entry = createRequire(source.entry).resolve("jose");
    expect(entry.startsWith(copied + "/")).toBe(true);
    const { importJWK, jwtVerify } = await import(pathToFileURL(entry).href);
    const config = settings();
    const key = signer(config);
    let valid = false;
    let rejected = false;
    try {
      const publicKey = await importJWK(key.jwk, "RS256");
      const result = await jwtVerify(key.assertion(), publicKey, {
        algorithms: ["RS256"],
        issuer: config.GATEWAY_ACCESS_ISSUER,
        audience: config.GATEWAY_ACCESS_AUD,
      });
      valid = result.payload.email === config.GATEWAY_ADMIN_EMAIL;
      const other = signer(config);
      try {
        await jwtVerify(other.assertion(), publicKey, { algorithms: ["RS256"] });
      } catch {
        rejected = true;
      }
    } catch {
      // Keep assertions and key material out of test diagnostics.
    }
    expect(valid).toBe(true);
    expect(rejected).toBe(true);
  } finally {
    rmSync(source.dir, { recursive: true, force: true });
  }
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
      const arrived = once(control.events, phase === "body" ? "headers" : "dns");
      const result = selfcheck(child, "deadline");
      await arrived;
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
