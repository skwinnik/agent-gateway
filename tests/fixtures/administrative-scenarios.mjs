import { test, expect } from "vite-plus/test";
import { rmSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { databaseObserver } from "./administrative-ui-database.mjs";
import { openStore } from "../../packages/process-storage/src/index.ts";
import { gatewayFixture, gatewayResourceFixture, launch, ready, stop } from "../source-fixture.mjs";
import { rawRequest, settings, signer, exclusivePort } from "./administrative-http.mjs";
import { keyService, controller, transportEnvironment } from "./administrative-jwks.mjs";
const gatewayResources = gatewayResourceFixture();

// A supplied accepted bundle entry is launched in place and never copied or rewritten.
// Pass its actual baked revision alongside entry; source fixtures bake the supplied revision.
export async function withAdministration(
  run,
  {
    entry,
    revision = "a".repeat(40),
    configured = false,
    response,
    configuration,
    inspectDatabase = false,
    childLifetime,
  } = {},
) {
  await exclusivePort();
  const source = gatewayFixture(entry, revision);
  const config = { ...settings(), ...configuration };
  const key = signer(config);
  const other = signer(config);
  const service = await keyService([key.jwk]);
  if (response) service.set(response(key, other));
  const stateDir = join(source.dir, "state");
  const storageEvents = join(source.dir, "storage-events");
  if (configured) openStore({ role: "gateway", stateDir, create: true }).close();
  const environment = {
    ...config,
    ...transportEnvironment(service),
    // These synthetic runtime values must never replace the baked revision.
    GATEWAY_REVISION: revision === "b".repeat(40) ? "c".repeat(40) : "b".repeat(40),
    REVISION: "d".repeat(40),
  };
  if (inspectDatabase)
    environment.NODE_OPTIONS += ` --require=${resolve("tests/fixtures/administrative-ui-database.cjs")}`;
  if (configured) {
    environment.NODE_OPTIONS += ` --require=${resolve("tests/fixtures/storage-lifecycle.cjs")}`;
    environment.STORAGE_EVENTS = storageEvents;
  }
  const child = launch(source.entry, configured ? ["--state-dir", stateDir] : [], environment, {
    childLifetime,
  });
  const control = controller(child);
  const database = inspectDatabase ? databaseObserver(child) : undefined;
  const requests = new Set();
  function request(assertion = key.assertion(), extra = {}) {
    const abort = new AbortController();
    const done = rawRequest(extra.target || "/api/admin/status", {
      headers: [
        ["Host", config.GATEWAY_ADMIN_HOST],
        ...(assertion === null ? [] : [["Cf-Access-Jwt-Assertion", assertion]]),
        ...(extra.headers || []),
      ],
      signal: abort.signal,
      pipeline: extra.pipeline,
    });
    // Observe rejection immediately while a scenario may still await a JWKS event.
    void done.catch(() => {});
    const pending = { done, abort: () => abort.abort() };
    requests.add(pending);
    return pending;
  }
  try {
    await ready(child);
    await run({
      child,
      config,
      key,
      other,
      service,
      control,
      request,
      stateDir,
      storageEvents,
      revision,
      configured,
      database,
    });
  } finally {
    for (const pending of requests) pending.abort();
    await Promise.allSettled([...requests].map((pending) => pending.done));
    database?.close();
    control.close();
    await stop(child);
    await service.close();
    const result = await child.done;
    rmSync(source.dir, { recursive: true, force: true });
    expect(control.counts.egress, "no unauthorized egress").toBe(0);
    expect(result.stdout.length, "neutral stdout").toBe(0);
    const stderr = result.stderr.replace(
      /^\(node:\d+\) ExperimentalWarning: SQLite is an experimental feature and might change at any time\n\(Use `node --trace-warnings \.\.\.` to show where the warning was created\)\n/gm,
      "",
    );
    expect(stderr.length, "neutral stderr").toBe(0);
  }
}

function deny(response) {
  expect(response.status, "protected denial status").toBe(403);
  expect(response.body.length, "denial contains no data").toBe(0);
  expect(response.headers["cache-control"] === "no-store", "denial is not cacheable").toBe(true);
  expect(response.headers.location === undefined, "no redirect").toBe(true);
  expect(response.headers["www-authenticate"] === undefined, "no challenge").toBe(true);
}
// Boolean comparisons keep unexpected response bodies out of failure output.
export function successfulResource(response, gateway, target = "/api/admin/status") {
  const resourceTypes = {
    "/": "text/html; charset=utf-8",
    "/assets/admin.css": "text/css; charset=utf-8",
    "/assets/admin.js": "text/javascript; charset=utf-8",
    "/assets/gate.svg": "image/svg+xml",
  };
  expect(
    Object.keys(gatewayResources).sort().join(",") === Object.keys(resourceTypes).sort().join(","),
    "fixed shared resource list",
  ).toBe(true);
  expect(response.status, "authorized resource status").toBe(200);
  expect(response.headers["cache-control"] === "no-store", "success is not cacheable").toBe(true);
  expect(response.headers.location === undefined, "no redirect").toBe(true);
  expect(response.headers["www-authenticate"] === undefined, "no challenge").toBe(true);
  if (target === "/api/admin/status") {
    expect(
      response.headers["content-type"] === "application/json; charset=utf-8",
      "status MIME",
    ).toBe(true);
    expect(Buffer.byteLength(response.body) <= 1024, "bounded status body").toBe(true);
    let value;
    try {
      value = JSON.parse(response.body);
    } catch {
      /* Assert without echoing the body. */
    }
    expect(
      value !== null && typeof value === "object" && !Array.isArray(value),
      "status object",
    ).toBe(true);
    expect(
      Object.keys(value).sort().join(",") === "revision,storageMode",
      "exact status fields",
    ).toBe(true);
    expect(
      typeof value.revision === "string" && /^[a-f0-9]{40}$/.test(value.revision),
      "typed full revision",
    ).toBe(true);
    expect(value.revision === gateway.revision, "actual baked revision").toBe(true);
    expect(
      value.storageMode === (gateway.configured ? "configured" : "diskless"),
      "actual serving mode",
    ).toBe(true);
  } else {
    expect(
      response.headers["content-type"] === resourceTypes[target],
      "literal resource MIME",
    ).toBe(true);
    const resource = gatewayResources[target];
    expect(response.headers["content-type"] === resource.contentType, "exact shared MIME").toBe(
      true,
    );
    expect(response.body === resource.body, "exact shared resource body").toBe(true);
    const meaningful = {
      "/": (body) =>
        body.includes('id="admin-status"') &&
        body.includes('id="admin-refresh"') &&
        body.includes('src="/assets/admin.js"') &&
        body.includes('href="/assets/admin.css"'),
      "/assets/admin.css": (body) =>
        body.includes("--paper:") &&
        body.includes("prefers-reduced-motion") &&
        body.includes(":focus-visible"),
      "/assets/admin.js": (body) =>
        body.includes("/api/admin/status") && body.includes("textContent"),
      "/assets/gate.svg": (body) =>
        body.includes("<svg") && body.includes("viewBox=") && body.includes("<path"),
    };
    expect(meaningful[target](response.body), "meaningful resource content").toBe(true);
  }
  return response;
}

async function warm(gateway, assertion = gateway.key.assertion()) {
  const response = await gateway.request(assertion).done;
  expect(gateway.service.calls(), "a real key fetch occurred").toBe(1);
  successfulResource(response, gateway);
  return response;
}
async function pendingFetch(gateway, pending, event = "request") {
  const emitter = event === "request" ? gateway.service.events : gateway.control.events;
  let listener;
  const arrived = new Promise((resolveEvent) => {
    listener = () => resolveEvent("key work");
    emitter.once(event, listener);
  });
  try {
    const outcome = await Promise.race([arrived, pending.done.then(() => "HTTP completed")]);
    expect(outcome, "key work must start before HTTP completes").toBe("key work");
  } finally {
    emitter.removeListener(event, listener);
  }
}
async function joinedRequest(gateway, assertion) {
  // The acknowledgment also drains earlier child IPC observations.
  await gateway.control.advance();
  const previous = gateway.control.counts.incoming;
  const pending = gateway.request(assertion);
  let listener;
  const arrived = new Promise((resolveEvent) => {
    listener = () => {
      if (gateway.control.counts.incoming > previous) resolveEvent("request dispatched");
    };
    gateway.control.events.on("incoming", listener);
  });
  try {
    expect(await Promise.race([arrived, pending.done.then(() => "HTTP completed")])).toBe(
      "request dispatched",
    );
    return pending;
  } finally {
    gateway.control.events.removeListener("incoming", listener);
  }
}
async function cleanExit(child) {
  let timer;
  try {
    const result = await Promise.race([
      child.done,
      new Promise((resolveExit) => {
        timer = setTimeout(() => resolveExit(null), 5000);
      }),
    ]);
    expect(result !== null, "shutdown completes within five seconds").toBe(true);
    return result;
  } finally {
    clearTimeout(timer);
  }
}
const time = () => Math.floor(Date.now() / 1000);

export function administrativeScenarios(options = {}) {
  const run = (callback, extra = {}) => withAdministration(callback, { ...options, ...extra });
  test.each(
    [false, true].flatMap((configured) =>
      ["/", "/assets/admin.css", "/assets/admin.js", "/assets/gate.svg", "/api/admin/status"].map(
        (target) => ({
          configured,
          target,
        }),
      ),
    ),
  )(
    "actual protected resource $target is read-only configured=$configured",
    async ({ configured, target }) => {
      await run(
        async (g) => {
          const startup = await g.database.snapshot();
          if (configured)
            expect(
              startup.database > 0 && startup.statement > 0,
              "real startup operations observed",
            ).toBe(true);
          else
            expect(
              startup.database === 0 && startup.statement === 0,
              "diskless startup performs no SQL",
            ).toBe(true);
          const controlled = await g.database.positiveControl();
          expect(
            controlled.database > startup.database && controlled.statement > startup.statement,
            "real in-memory SQL is counted by both operation probes",
          ).toBe(true);
          const baseline = await g.database.snapshot();
          const assertion = g.key.assertion({ exp: time() + 30 });
          successfulResource(await g.request(assertion, { target }).done, g, target);
          successfulResource(await g.request(assertion, { target }).done, g, target);
          deny(await g.request(null, { target }).done);
          deny(await g.request(g.key.assertion({ email: "other@example.test" }), { target }).done);
          deny(await g.request(g.other.assertion({}, { kid: g.key.jwk.kid }), { target }).done);
          deny(await g.request(g.key.assertion({ exp: time() - 1 }), { target }).done);
          // The exact previously accepted assertion must lose access with a warm key cache.
          await g.control.advance({ wall: 31000 });
          deny(await g.request(assertion, { target }).done);
          successfulResource(await g.request(undefined, { target }).done, g, target);
          expect(
            await g.database.snapshot(),
            "no database inspection or mutation after startup",
          ).toEqual(baseline);
          expect(g.service.calls()).toBe(1);
          expect(g.control.counts.cert).toBe(1);
        },
        {
          configured,
          inspectDatabase: true,
          revision: options.revision ?? "0123456789abcdef".repeat(2) + "01234567",
        },
      );
    },
  );

  const identities = [
    ["wrong issuer", () => ({ iss: "https://different-team.cloudflareaccess.com" })],
    ["missing issuer", () => ({ iss: undefined })],
    ["mistyped issuer", () => ({ iss: 1 })],
    ["wrong audience", () => ({ aud: randomBytes(32).toString("hex") })],
    ["missing audience", () => ({ aud: undefined })],
    ["mistyped audience", () => ({ aud: 1 })],
    ["empty audience array", () => ({ aud: [] })],
    ["mixed audience array", (g) => ({ aud: [g.config.GATEWAY_ACCESS_AUD, 1] })],
    ["wrong email", () => ({ email: "other@example.test" })],
    ["email case", () => ({ email: "Operator@example.test" })],
    ["missing email", () => ({ email: undefined })],
    ["mistyped email", () => ({ email: ["operator@example.test"] })],
    ["wrong type", () => ({ type: "service" })],
    ["missing type", () => ({ type: undefined })],
    ["mistyped type", () => ({ type: true })],
    ["missing subject", () => ({ sub: undefined })],
    ["blank subject", () => ({ sub: " " })],
    ["mistyped subject", () => ({ sub: 1 })],
    ["service subject with email", () => ({ common_name: "fictional-service" })],
    [
      "service subject without email",
      () => ({ common_name: "fictional-service", email: undefined }),
    ],
    ...["exp", "nbf", "iat"].flatMap((claim) => [
      [`missing ${claim}`, () => ({ [claim]: undefined })],
      [`string ${claim}`, () => ({ [claim]: String(time()) })],
      [`null ${claim}`, () => ({ [claim]: null })],
      [`boolean ${claim}`, () => ({ [claim]: true })],
      [`object ${claim}`, () => ({ [claim]: {} })],
      [`fractional ${claim}`, () => ({ [claim]: time() + 0.5 })],
      [`array ${claim}`, () => ({ [claim]: [time()] })],
    ]),
    ["expired", () => ({ exp: time() - 1 })],
    ["expiry equality", () => ({ exp: time() })],
    ["future not before", () => ({ nbf: time() + 120 })],
    ["future issued at", () => ({ iat: time() + 120 })],
    ["issued after expiration", () => ({ iat: time() + 240, exp: time() + 120 })],
    ["not before equals expiration", () => ({ nbf: time() + 120, exp: time() + 120 })],
  ];
  test.each(identities)("signed human claim rejection: %s", async (_label, claims) => {
    await run(async (g) => deny(await g.request(g.key.assertion(claims(g))).done));
  });
  test("real wrong signature denies without retrying a known key", async () => {
    await run(async (g) => {
      await warm(g);
      await g.control.advance({ monotonic: 30001 });
      deny(await g.request(g.other.assertion({}, { kid: g.key.jwk.kid })).done);
      expect(g.service.calls()).toBe(1);
    });
  });
  const compact = [
    ["wrong algorithm", (g) => g.key.assertion({}, { alg: "RS512" })],
    ["missing algorithm", (g) => g.key.assertion({}, { alg: undefined })],
    ["missing key id", (g) => g.key.assertion({}, { kid: undefined })],
    ["blank key id", (g) => g.key.assertion({}, { kid: " " })],
    ["mistyped key id", (g) => g.key.assertion({}, { kid: 1 })],
    ["long key id", (g) => g.key.assertion({}, { kid: "x".repeat(129) })],
    [
      "unsupported critical header",
      (g) => g.key.assertion({}, { crit: ["fictional"], fictional: true }),
    ],
    ["two segments", (g) => g.key.assertion().split(".").slice(0, 2).join(".")],
    [
      "empty segment",
      (g) =>
        g.key
          .assertion()
          .split(".")
          .map((part, i) => (i === 1 ? "" : part))
          .join("."),
    ],
    ["four segments", (g) => `${g.key.assertion()}.${randomBytes(8).toString("base64url")}`],
    ["invalid alphabet", (g) => `${g.key.assertion()}+`],
    [
      "invalid header JSON",
      (g) =>
        [Buffer.from("{").toString("base64url"), ...g.key.assertion().split(".").slice(1)].join(
          ".",
        ),
    ],
    [
      "nonobject header",
      (g) =>
        [Buffer.from("[]").toString("base64url"), ...g.key.assertion().split(".").slice(1)].join(
          ".",
        ),
    ],
  ];
  test.each(compact)("local compact rejection before fetching: %s", async (_label, assertion) => {
    await run(async (g) => {
      const response = await g.request(assertion(g)).done;
      expect(g.service.calls()).toBe(0);
      expect(g.control.counts.cert).toBe(0);
      deny(response);
    });
  });
  test("oversized compact parser boundary discloses no administrative data", async () => {
    await run(async (g) => {
      const assertion = g.key.assertion({ padding: "x".repeat(17000) });
      expect(Buffer.byteLength(assertion) > 16384).toBe(true);
      const response = await g.request(assertion).done;
      expect(response.status >= 400 && response.status < 500).toBe(true);
      expect(response.body.length).toBe(0);
      expect(g.control.counts.cert).toBe(0);
    });
  });
  const substitutes = [
    ["cookie", (g) => [["Cookie", `CF_Authorization=${g.key.assertion()}`]]],
    ["forwarded host", (g) => [["X-Forwarded-Host", g.config.GATEWAY_ADMIN_HOST]]],
    ["forwarded identity", (g) => [["Forwarded", `host=${g.config.GATEWAY_ADMIN_HOST}`]]],
    ["email header", (g) => [["Cf-Access-Authenticated-User-Email", g.config.GATEWAY_ADMIN_EMAIL]]],
    ["bearer", (g) => [["Authorization", `Bearer ${g.key.assertion()}`]]],
    ["agent credential", (g) => [["X-Agent-Token", g.key.assertion()]]],
    ["channel credential", (g) => [["X-Channel-Token", g.key.assertion()]]],
    [
      "service credentials",
      () => [
        ["CF-Access-Client-Id", randomBytes(16).toString("hex")],
        ["CF-Access-Client-Secret", randomBytes(32).toString("hex")],
      ],
    ],
  ];
  test.each(substitutes)("substitute cannot authorize: %s", async (_label, headers) => {
    await run(async (g) => {
      const response = await g.request(null, { headers: headers(g) }).done;
      expect(g.service.calls()).toBe(0);
      deny(response);
    });
  });
  test.each(["string audience", "array audience", "token key locations"])(
    "eligible assertion fetches only fixed keys: %s",
    async (kind) => {
      await run(async (g) => {
        const claims =
          kind === "array audience"
            ? { aud: ["fictional-other", g.config.GATEWAY_ACCESS_AUD] }
            : {};
        const header =
          kind === "token key locations"
            ? { jku: "https://other.example.test/keys", x5u: "https://other.example.test/cert" }
            : {};
        await warm(g, g.key.assertion(claims, header));
        expect(g.control.counts.cert).toBe(1);
      });
    },
  );
  test.each(["headers", "body"])(
    "expiry during held key %s uses the current wall clock",
    async (phase) => {
      await run(async (g) => {
        g.service.set({ hold: phase });
        const pending = g.request(g.key.assertion({ exp: time() + 30 }));
        await pendingFetch(g, pending, phase === "body" ? "headers" : "request");
        await g.control.advance({ wall: 31000 });
        g.service.release();
        const expired = await pending.done;
        deny(expired);
        const fresh = await g.request().done;
        successfulResource(fresh, g);
        expect(g.service.calls()).toBe(1);
      });
    },
  );
  test.each(["expiry", "missing assertion", "wrong identity", "future nbf", "future iat"])(
    "repeated requests recheck eligibility: %s",
    async (kind) => {
      await run(async (g) => {
        const claims =
          kind === "expiry"
            ? { exp: time() + 30 }
            : kind === "future nbf"
              ? { nbf: time() + 30 }
              : kind === "future iat"
                ? { iat: time() + 30 }
                : {};
        const assertion = g.key.assertion(claims);
        if (kind.startsWith("future")) {
          deny(await g.request(assertion).done);
          expect(g.service.calls()).toBe(1);
          await g.control.advance({ wall: 31000 });
          successfulResource(await g.request(assertion).done, g);
        } else {
          const initial = await warm(g, assertion);
          if (kind === "expiry") await g.control.advance({ wall: 31000 });
          const repeated = await g.request(
            kind === "missing assertion"
              ? null
              : kind === "wrong identity"
                ? g.key.assertion({ email: "other@example.test" })
                : assertion,
          ).done;
          deny(repeated);
          expect(repeated.status === initial.status).toBe(false);
        }
        expect(g.service.calls()).toBe(1);
      });
    },
  );

  test("rotation atomically removes old keys and coalesces new callers", async () => {
    await run(async (g) => {
      await warm(g);
      await g.control.advance({ monotonic: 30001 });
      g.service.set({ hold: "headers" });
      const pending = g.request(g.other.assertion());
      await pendingFetch(g, pending);
      const joined = await joinedRequest(g, g.other.assertion());
      g.service.release({ keys: [g.other.jwk] });
      for (const response of await Promise.all([pending.done, joined.done]))
        successfulResource(response, g);
      expect(g.service.calls()).toBe(2);
      deny(await g.request(g.key.assertion()).done);
      expect(g.service.calls()).toBe(2);
    });
  });
  test("unknown keys respect cooldown while fresh known keys remain usable", async () => {
    await run(async (g) => {
      await warm(g);
      for (let i = 0; i < 3; i++) deny(await g.request(g.other.assertion()).done);
      expect(g.service.calls()).toBe(1);
      await g.control.advance({ monotonic: 29000 });
      deny(await g.request(g.other.assertion()).done);
      expect(g.service.calls()).toBe(1);
      await g.control.advance({ monotonic: 1001 });
      g.service.set({ status: 503, body: "" });
      deny(await g.request(g.other.assertion()).done);
      expect(g.service.calls()).toBe(2);
      successfulResource(await g.request(g.key.assertion()).done, g);
      deny(await g.request(g.other.assertion()).done);
      expect(g.service.calls()).toBe(2);
    });
  });
  test.each(["successful refresh", "failed refresh"])(
    "five-minute monotonic freshness and stale rejection: %s",
    async (kind) => {
      await run(async (g) => {
        await warm(g);
        await g.control.advance({ wall: 600000 });
        successfulResource(await g.request(g.key.assertion()).done, g);
        expect(g.service.calls()).toBe(1);
        await g.control.advance({ monotonic: 299000 });
        successfulResource(await g.request(g.key.assertion()).done, g);
        expect(g.service.calls()).toBe(1);
        await g.control.advance({ monotonic: 1001 });
        if (kind === "failed refresh") g.service.set({ status: 503, body: "" });
        const response = await g.request(g.key.assertion()).done;
        if (kind === "failed refresh") {
          deny(response);
          deny(await g.request(g.key.assertion()).done);
          expect(g.service.calls()).toBe(2);
          await g.control.advance({ monotonic: 30001 });
          g.service.set({ keys: [g.key.jwk] });
          successfulResource(await g.request(g.key.assertion()).done, g);
          expect(g.service.calls()).toBe(3);
        } else {
          successfulResource(response, g);
          expect(g.service.calls()).toBe(2);
        }
      });
    },
  );
  test("failed cold fetch cooldown permits recovery only after thirty seconds", async () => {
    await run(async (g) => {
      g.service.set({ status: 503, body: "" });
      const first = await g.request().done;
      expect(g.service.calls(), "a real key fetch occurred").toBe(1);
      deny(first);
      await g.control.advance({ monotonic: 29000 });
      deny(await g.request().done);
      expect(g.service.calls()).toBe(1);
      await g.control.advance({ monotonic: 1001 });
      g.service.set({ keys: [g.key.jwk] });
      successfulResource(await g.request().done, g);
      expect(g.service.calls()).toBe(2);
    });
  });
  test("unknown key attempts only one refresh per request", async () => {
    await run(async (g) => {
      await warm(g);
      await g.control.advance({ monotonic: 30001 });
      deny(await g.request(g.other.assertion()).done);
      expect(g.service.calls()).toBe(2);
      successfulResource(await g.request().done, g);
      expect(g.service.calls()).toBe(2);
    });
  });
  test("wrong signature on a cold cache denies after the real key fetch", async () => {
    await run(async (g) => {
      const response = await g.request(g.other.assertion({}, { kid: g.key.jwk.kid })).done;
      deny(response);
      expect(g.service.calls()).toBe(1);
    });
  });
  test("maximum allowed key id remains eligible", async () => {
    await run(async (g) => {
      const kid = randomBytes(64).toString("hex");
      g.service.set({ keys: [{ ...g.key.jwk, kid }] });
      await warm(g, g.key.assertion({}, { kid }));
    });
  });
  const invalidSets = [
    ["empty set", () => ({ keys: [] })],
    ["missing set", () => ({ body: JSON.stringify({}) })],
    ["nonobject document", () => ({ body: JSON.stringify([]) })],
    ["malformed JSON", () => ({ body: "{" })],
    ["duplicate key id", (key) => ({ keys: [key.jwk, key.jwk] })],
    [
      "invalid unselected key",
      (key) => ({
        keys: [key.jwk, { ...key.jwk, kid: randomBytes(12).toString("hex"), n: undefined }],
      }),
    ],
    [
      "too many keys",
      (key) => ({
        keys: Array.from({ length: 17 }, (_, i) => ({
          ...key.jwk,
          kid: i ? randomBytes(12).toString("hex") : key.jwk.kid,
        })),
      }),
    ],
    ...[
      ["missing key id", () => ({ kid: undefined })],
      ["blank key id", () => ({ kid: " " })],
      ["wrong key type", () => ({ kty: "EC" })],
      ["encryption key", () => ({ use: "enc" })],
      ["incompatible algorithm", () => ({ alg: "RS512" })],
      ["incompatible operations", () => ({ key_ops: ["encrypt"] })],
      ["private material", () => ({ d: randomBytes(64).toString("base64url") })],
      ["short modulus", () => ({ n: randomBytes(128).toString("base64url") })],
      ["missing modulus", () => ({ n: undefined })],
      ["missing exponent", () => ({ e: undefined })],
      ["invalid modulus", () => ({ n: "*" })],
    ].map(([label, change]) => [label, (key) => ({ keys: [{ ...key.jwk, ...change() }] })]),
  ];
  test.each(invalidSets)("complete key set rejection: %s", async (_label, response) => {
    await run(
      async (g) => {
        const denied = await g.request().done;
        expect(g.service.calls(), "a real key fetch occurred").toBe(1);
        deny(denied);
        deny(await g.request().done);
        expect(g.service.calls()).toBe(1);
      },
      { response },
    );
  });
  test.each([301, 302, 307, 308, 204, 401, 403, 404, 500, 503])(
    "key HTTP status fails closed without redirects or retry: %s",
    async (status) => {
      await run(
        async (g) => {
          const response = await g.request().done;
          expect(g.service.calls(), "a real key fetch occurred").toBe(1);
          deny(response);
          expect(g.control.counts.cert).toBe(1);
        },
        {
          response: () => ({
            status,
            body: "",
            headers: { Location: "https://other.example.test/keys" },
          }),
        },
      );
    },
  );
  test.each(["advertised oversize", "streamed oversize", "disconnect"])(
    "key response transport rejection: %s",
    async (kind) => {
      await run(
        async (g) => {
          const started = performance.now();
          const response = await g.request().done;
          expect(g.service.calls(), "a real key fetch occurred").toBe(1);
          deny(response);
          expect(performance.now() - started).toBeLessThan(4000);
          expect(g.control.counts.cert).toBe(1);
        },
        {
          response: (key) =>
            kind === "disconnect"
              ? { disconnect: true }
              : kind === "advertised oversize"
                ? { headers: { "Content-Length": "65537" }, body: " ".repeat(65537) }
                : { chunks: [JSON.stringify({ keys: [key.jwk] }), " ".repeat(65537)] },
        },
      );
    },
  );
  test("exact streamed byte limit retains usable keys", async () => {
    await run(
      async (g) => {
        await warm(g);
      },
      {
        response: (key) => {
          const body = JSON.stringify({ keys: [key.jwk] });
          return { chunks: [body, " ".repeat(65536 - Buffer.byteLength(body))] };
        },
      },
    );
  });
  test("sixteen unique signing keys remain eligible", async () => {
    await run(
      async (g) => {
        await warm(g);
      },
      {
        response: (key) => ({
          keys: Array.from({ length: 16 }, (_, i) => ({
            ...key.jwk,
            kid: i ? randomBytes(12).toString("hex") : key.jwk.kid,
          })),
        }),
      },
    );
  });
  test.each(["dns", "headers", "body"])(
    "stalled key %s obeys fetch and verification deadlines",
    async (phase) => {
      await run(async (g) => {
        g.service.set({ hold: phase });
        if (phase === "dns") await g.control.advance({ stallDns: true });
        const started = performance.now();
        const pending = g.request();
        await pendingFetch(
          g,
          pending,
          phase === "dns" ? "dns" : phase === "body" ? "headers" : "request",
        );
        deny(await pending.done);
        // Small scheduling tolerance measures the three-second network deadline;
        // the independent four-second request ceiling remains strict.
        expect(performance.now() - started).toBeLessThan(3100);
        expect(performance.now() - started).toBeLessThan(4000);
        expect(g.control.counts.cert).toBe(1);
        expect(await g.service.idle(), "key transport is cancelled").toBe(true);
        expect(g.service.calls()).toBe(phase === "dns" ? 0 : 1);
      });
    },
  );
  test("concurrent cold requests share one fetch and capacity rejects excess", async () => {
    await run(async (g) => {
      g.service.set({ hold: "headers" });
      const first = g.request();
      await pendingFetch(g, first);
      const rest = Array.from({ length: 64 }, () => g.request());
      const excess = await Promise.race(rest.map((pending) => pending.done));
      deny(excess);
      expect(g.service.calls()).toBe(1);
      g.service.release();
      const results = await Promise.all([first, ...rest].map((pending) => pending.done));
      expect(results.filter((response) => response.status === 403).length).toBe(1);
      expect(results.filter((response) => response.status === 200).length).toBe(64);
      for (const response of results) {
        if (response.status === 403) deny(response);
        else successfulResource(response, g);
      }
      expect(g.service.calls()).toBe(1);
      successfulResource(await g.request().done, g);
    });
  });
  test.each([false, true])(
    "refresh overlap recovers capacity after partial HTTP disconnect configured=%s",
    async (configured) => {
      await run(
        async (g) => {
          const eligible = (response) => successfulResource(response, g);
          const phase = async (promise) => {
            let timer;
            try {
              return await Promise.race([
                promise,
                new Promise((_, reject) => {
                  timer = setTimeout(
                    () => reject(new Error("Refresh overlap HTTP phase deadline")),
                    1000,
                  );
                }),
              ]);
            } finally {
              clearTimeout(timer);
            }
          };
          eligible(await phase(g.request().done));
          expect(g.service.calls()).toBe(1);
          await g.control.advance({ monotonic: 30001 });
          g.service.set({ hold: "body" });
          const incoming = g.control.counts.incoming;
          const headers = g.control.counts.headers;
          let observe;
          const admitted = new Promise((done) => {
            observe = () => {
              if (
                g.control.counts.incoming === incoming + 64 &&
                g.control.counts.headers === headers + 1
              )
                done();
            };
            g.control.events.on("incoming", observe);
            g.control.events.on("headers", observe);
          });
          try {
            const assertion = g.other.assertion();
            const pending = Array.from({ length: 64 }, () => g.request(assertion));
            let settled = 0;
            for (const request of pending)
              void request.done.then(
                () => {
                  settled++;
                },
                () => {
                  settled++;
                },
              );
            await phase(admitted);
            await g.control.advance();
            expect(settled, "all 64 dispatched requests remain held").toBe(0);
            deny(await phase(g.request().done));
            expect(g.service.calls()).toBe(2);
            expect(g.service.active()).toBe(1);
            for (const request of pending.slice(0, 63)) request.abort();
            const abandoned = await phase(
              Promise.all(pending.slice(0, 63).map((request) => request.done)),
            );
            expect(
              abandoned.every(
                (response) =>
                  response.bytes === 0 &&
                  response.body.length === 0 &&
                  Number.isNaN(response.status),
              ),
            ).toBe(true);
            // Observe server-side capacity recovery through real requests: local
            // socket close alone does not acknowledge the server's abort handler.
            let recovered = false;
            const deadline = performance.now() + 1000;
            while (!recovered && performance.now() < deadline) {
              const response = await phase(g.request().done);
              if (response.status === 403) deny(response);
              else {
                eligible(response);
                recovered = true;
              }
            }
            expect(recovered, "known-key eligibility recovers before fetch release").toBe(true);
            expect(settled, "the survivor remains held").toBe(63);
            expect(g.service.active()).toBe(1);
            expect(g.service.calls()).toBe(2);
            g.service.release({ keys: [g.key.jwk, g.other.jwk] });
            eligible(await phase(pending[63].done));
            eligible(await phase(g.request().done));
            eligible(await phase(g.request(g.other.assertion()).done));
            expect(await g.service.idle()).toBe(true);
            expect(g.service.active()).toBe(0);
            expect(g.service.calls()).toBe(2);
          } finally {
            g.control.events.removeListener("incoming", observe);
            g.control.events.removeListener("headers", observe);
            g.service.release({ keys: [g.key.jwk, g.other.jwk] });
          }
        },
        { configured },
      );
    },
  );
  test("client disconnect cancels only its waiter", async () => {
    await run(async (g) => {
      g.service.set({ hold: "headers" });
      const disconnected = g.request();
      await pendingFetch(g, disconnected);
      const survivor = await joinedRequest(g);
      disconnected.abort();
      const abandoned = await disconnected.done;
      expect(abandoned.body.length).toBe(0);
      expect(abandoned.bytes).toBe(0);
      expect(await g.service.idle(), "surviving waiter retains upstream").toBe(false);
      g.service.release();
      successfulResource(await survivor.done, g);
      expect(g.service.calls()).toBe(1);
      successfulResource(await g.request().done, g);
    });
  });
  test.each([1, 2])(
    "last waiter disconnect promptly aborts upstream pipeline=%s",
    async (pipeline) => {
      await run(async (g) => {
        g.service.set({ hold: "body" });
        await g.control.advance();
        const incoming = g.control.counts.incoming;
        const abandoned = g.request(undefined, { pipeline });
        await pendingFetch(g, abandoned, "headers");
        // IPC acknowledgment drains dispatch observations, including pipelined requests.
        await g.control.advance();
        expect(g.control.counts.incoming - incoming).toBe(pipeline);
        abandoned.abort();
        expect((await abandoned.done).bytes).toBe(0);
        expect(await g.service.idle(), "last waiter promptly releases upstream").toBe(true);
        g.service.release();
        deny(await g.request().done);
        expect(g.service.calls()).toBe(1);
        await g.control.advance({ monotonic: 30001 });
        g.service.set({ keys: [g.key.jwk] });
        successfulResource(await g.request().done, g);
        expect(g.service.calls()).toBe(2);
      });
    },
  );
  test.each(
    [false, true].flatMap((configured) =>
      ["SIGINT", "SIGTERM"].flatMap((signal) =>
        ["headers", "body"].map((phase) => ({ configured, signal, phase })),
      ),
    ),
  )(
    "pending $phase cleanup on $signal configured=$configured",
    async ({ configured, signal, phase }) => {
      await run(
        async (g) => {
          g.service.set({ hold: phase });
          const pending = g.request();
          await pendingFetch(g, pending, phase === "body" ? "headers" : "request");
          const started = performance.now();
          g.child.child.kill(signal);
          expect(await g.service.idle(), "signal promptly aborts upstream before deadline").toBe(
            true,
          );
          g.service.release();
          const result = await cleanExit(g.child);
          expect(result.code).toBe(0);
          expect(result.signal === null).toBe(true);
          expect(performance.now() - started).toBeLessThan(5000);
          const response = await pending.done;
          expect(response.body.length).toBe(0);
          expect(response.bytes, "no partial or late response bytes").toBe(0);
          expect(Number.isNaN(response.status)).toBe(true);
          if (configured) {
            const events = readFileSync(g.storageEvents, "utf8").trim().split("\n");
            expect(events.filter((event) => event === "writer-closed").length).toBe(1);
            expect(events.filter((event) => event === "writer-close-attempt").length).toBe(1);
            openStore({ role: "gateway", stateDir: g.stateDir }).close();
          }
          expect(await g.service.idle(), "shutdown releases upstream sockets").toBe(true);
          expect(g.service.active()).toBe(0);
        },
        { configured },
      );
    },
    7500,
  );
}
