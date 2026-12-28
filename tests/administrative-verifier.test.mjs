import { test, expect } from "vite-plus/test";
import { verifyAdministrativeAssertion } from "../apps/gateway/src/administrative-verifier.ts";
import { settings, signer } from "./fixtures/administrative-http.mjs";
import { generateKeyPairSync, sign, webcrypto } from "node:crypto";
import { resolve } from "node:path";
import { EventEmitter, once } from "node:events";
import { launch, stop } from "./source-fixture.mjs";
import { controller } from "./fixtures/administrative-jwks.mjs";

const config = settings();
const identity = {
  issuer: config.GATEWAY_ACCESS_ISSUER,
  audience: config.GATEWAY_ACCESS_AUD,
  email: config.GATEWAY_ADMIN_EMAIL,
};
const key = signer(config);
const other = signer(config);
const rawKey = generateKeyPairSync("rsa", { modulusLength: 2048 });
const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const header = { alg: "RS256", kid: "raw-key" };
function rawAssertion(payload, protectedHeader = encode(header)) {
  const input = `${protectedHeader}.${Buffer.from(payload).toString("base64url")}`;
  return `${input}.${sign("RSA-SHA256", Buffer.from(input), rawKey.privateKey).toString("base64url")}`;
}
function claims() {
  const now = Math.floor(Date.now() / 1000);
  return {
    iss: identity.issuer,
    aud: identity.audience,
    email: identity.email,
    type: "app",
    sub: "fictional-person",
    iat: now,
    nbf: now,
    exp: now + 3600,
  };
}

// Only booleans and counts reach assertions, including unexpected exceptions.
async function outcome(token, provider = () => key.publicKey) {
  try {
    return { result: await verifyAdministrativeAssertion(token, identity, provider), threw: false };
  } catch {
    return { result: null, threw: true };
  }
}

test("accepts a real signed human assertion with a supplied trusted key", async () => {
  let calls = 0;
  const result = await verifyAdministrativeAssertion(key.assertion(), identity, (kid) => {
    calls++;
    return kid === key.jwk.kid ? key.publicKey : undefined;
  });
  expect(result !== null).toBe(true);
  expect(calls).toBe(1);
  expect(result.isCurrent()).toBe(true);
  expect(Object.isFrozen(result)).toBe(true);
  expect(Object.keys(result).length === 1 && Object.keys(result)[0] === "isCurrent").toBe(true);
});

test("accepts a trusted WebCrypto key from an asynchronous provider", async () => {
  let valid = false;
  try {
    const publicKey = await webcrypto.subtle.importKey(
      "jwk",
      key.jwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
    const { result, threw } = await outcome(key.assertion(), async () => publicKey);
    valid = !threw && result?.isCurrent() === true;
  } catch {
    // Keep key import diagnostics out of assertions and test output.
  }
  expect(valid).toBe(true);
});

test.each([
  { name: "audience string", patch: {} },
  { name: "audience array", patch: { aud: ["another-audience", identity.audience] } },
  { name: "single audience array", patch: { aud: [identity.audience] } },
  { name: "explicit encoded payload", header: { b64: true } },
  { name: "maximum kid", header: { kid: "k".repeat(128) } },
  { name: "time lower boundaries", fresh: true },
])("accepts $name", async ({ patch = {}, header: extra = {}, fresh }) => {
  const token = key.assertion(fresh ? claims() : patch, extra);
  const { result, threw } = await outcome(token);
  expect(threw).toBe(false);
  expect(result !== null).toBe(true);
  expect(result?.isCurrent()).toBe(true);
});

const identityCases = [];
for (const field of ["iss", "aud", "email", "type", "sub"]) {
  for (const [kind, value] of Object.entries({
    missing: undefined,
    null: null,
    number: 7,
    boolean: true,
    object: {},
    empty: "",
    blank: " \t\n",
  }))
    identityCases.push({ name: `${field} ${kind}`, patch: { [field]: value } });
  if (field !== "aud")
    identityCases.push({ name: `${field} array`, patch: { [field]: [claims()[field]] } });
}
identityCases.push(
  { name: "issuer mismatch", patch: { iss: `${identity.issuer}/` } },
  { name: "issuer case mismatch", patch: { iss: identity.issuer.toUpperCase() } },
  { name: "email case mismatch", patch: { email: identity.email.toUpperCase() } },
  { name: "email whitespace", patch: { email: ` ${identity.email}` } },
  { name: "different email", patch: { email: "another@example.test" } },
  { name: "service type", patch: { type: "service" } },
  { name: "type case", patch: { type: "APP" } },
  { name: "audience mismatch", patch: { aud: "other" } },
  { name: "audience empty array", patch: { aud: [] } },
  { name: "audience unmatched array", patch: { aud: ["other"] } },
);
for (const [kind, value] of Object.entries({
  number: 1,
  null: null,
  object: {},
  boolean: true,
  "nested array": [],
})) {
  identityCases.push({
    name: `mixed audience ${kind}`,
    patch: { aud: [identity.audience, value] },
  });
}
for (const [kind, value] of Object.entries({
  string: "service",
  empty: "",
  null: null,
  false: false,
  number: 0,
  object: {},
})) {
  identityCases.push({ name: `service subject ${kind}`, patch: { common_name: value } });
}
test.each(identityCases)("rejects identity: $name", async ({ patch }) => {
  let calls = 0;
  const { result, threw } = await outcome(key.assertion(patch), () => {
    calls++;
    return key.publicKey;
  });
  expect(threw).toBe(false);
  expect(result === null).toBe(true);
  expect(calls).toBe(1);
});

const timeCases = [];
for (const field of ["exp", "nbf", "iat"]) {
  for (const [kind, value] of Object.entries({
    missing: undefined,
    null: null,
    string: "1",
    boolean: true,
    array: [1],
    object: {},
    fraction: 1.5,
  }))
    timeCases.push({ name: `${field} ${kind}`, patch: () => ({ [field]: value }) });
}
timeCases.push(
  { name: "expiration boundary", patch: () => ({ exp: Math.floor(Date.now() / 1000) }) },
  { name: "expired", patch: () => ({ exp: Math.floor(Date.now() / 1000) - 1 }) },
  { name: "future issuance", patch: () => ({ iat: Math.floor(Date.now() / 1000) + 60 }) },
  { name: "future validity", patch: () => ({ nbf: Math.floor(Date.now() / 1000) + 60 }) },
  { name: "issuance after expiration", patch: () => ({ iat: claims().exp + 1 }) },
  { name: "validity at expiration", patch: () => ({ nbf: claims().exp }) },
  { name: "validity after expiration", patch: () => ({ nbf: claims().exp + 1 }) },
);
test.each(timeCases)("rejects time: $name", async ({ patch }) => {
  const { result, threw } = await outcome(key.assertion(patch()));
  expect(threw).toBe(false);
  expect(result === null).toBe(true);
});

const syntaxCases = [
  { name: "undefined", token: () => undefined },
  { name: "null", token: () => null },
  { name: "object", token: () => ({}) },
  { name: "empty", token: () => "" },
  { name: "two segments", token: () => "e30.e30" },
  { name: "four segments", token: () => "e30.e30.e30.e30" },
  { name: "oversized", token: () => "a".repeat(16385) },
  { name: "combined", token: () => `${key.assertion()},${key.assertion()}` },
];
for (let segment = 0; segment < 3; segment++) {
  for (const [kind, value] of [
    ["empty", ""],
    ["padding", "e30="],
    ["invalid alphabet", "e+0"],
    ["whitespace", "e 0"],
    ["impossible length", "a"],
    ["noncanonical bits", "e31"],
  ]) {
    syntaxCases.push({
      name: `segment ${segment} ${kind}`,
      token: () => {
        const parts = key.assertion().split(".");
        parts[segment] = value;
        return parts.join(".");
      },
    });
  }
}
for (const [kind, value] of Object.entries({
  null: null,
  array: [],
  string: "header",
  number: 1,
  "missing alg": { kid: "k" },
  "missing kid": { alg: "RS256" },
}))
  syntaxCases.push({ name: `header ${kind}`, token: () => `${encode(value)}.e30.e30` });
for (const [kind, patch] of Object.entries({
  none: { alg: "none" },
  HS256: { alg: "HS256" },
  PS256: { alg: "PS256" },
  "alg number": { alg: 1 },
  "alg array": { alg: ["RS256"] },
  "empty kid": { kid: "" },
  "blank kid": { kid: " \t" },
  "long kid": { kid: "k".repeat(129) },
  "numeric kid": { kid: 1 },
  "kid array": { kid: ["k"] },
  "kid null": { kid: null },
  "unknown crit": { crit: ["extension"], extension: true },
  "empty crit": { crit: [] },
  "null crit": { crit: null },
  "string crit": { crit: "b64" },
  "numeric crit": { crit: [1] },
  "unencoded payload": { b64: false, crit: ["b64"] },
  "unencoded without crit": { b64: false },
  "b64 string": { b64: "true" },
  "b64 null": { b64: null },
}))
  syntaxCases.push({ name: `header ${kind}`, token: () => key.assertion({}, patch) });
for (const [kind, bytes] of [
  ["invalid JSON", Buffer.from("{")],
  [
    "malformed UTF8",
    Buffer.concat([Buffer.from('{"alg":"RS256","kid":"'), Buffer.from([0xff]), Buffer.from('"}')]),
  ],
  [
    "UTF8 BOM",
    Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(JSON.stringify(header))]),
  ],
])
  syntaxCases.push({
    name: `header ${String(kind)}`,
    token: () => `${bytes.toString("base64url")}.e30.e30`,
  });
test.each(syntaxCases)("rejects before key lookup: $name", async ({ token }) => {
  let calls = 0;
  const { result, threw } = await outcome(token(), () => {
    calls++;
    return key.publicKey;
  });
  expect(threw).toBe(false);
  expect(result === null).toBe(true);
  expect(calls).toBe(0);
});

test("ignores supplied key locations and gives the provider only kid", async () => {
  const token = key.assertion(
    {},
    {
      jku: "https://unused.example.test/keys",
      x5u: "https://unused.example.test/cert",
      jwk: other.jwk,
      x5c: ["unused"],
    },
  );
  let validArguments = false;
  const { result, threw } = await outcome(token, (...args) => {
    validArguments = args.length === 1 && args[0] === key.jwk.kid;
    return key.publicKey;
  });
  expect(threw).toBe(false);
  expect(validArguments).toBe(true);
  expect(result?.isCurrent()).toBe(true);
});

test.each([
  { name: "wrong signature", token: () => other.assertion({}, { kid: key.jwk.kid }) },
  {
    name: "altered payload",
    token: () => {
      const parts = key.assertion().split(".");
      parts[1] = encode({ ...claims(), sub: "altered" });
      return parts.join(".");
    },
  },
  {
    name: "altered signature",
    token: () => {
      const parts = key.assertion().split(".");
      const bytes = Buffer.from(parts[2], "base64url");
      bytes[0] ^= 1;
      parts[2] = bytes.toString("base64url");
      return parts.join(".");
    },
  },
])("rejects $name after one lookup", async ({ token }) => {
  let calls = 0;
  const { result, threw } = await outcome(token(), () => {
    calls++;
    return key.publicKey;
  });
  expect(threw).toBe(false);
  expect(result === null).toBe(true);
  expect(calls).toBe(1);
});

test.each([
  { name: "missing key", provider: () => undefined },
  { name: "null key", provider: () => null },
  { name: "invalid key", provider: () => ({}) },
  {
    name: "synchronous provider error",
    provider: () => {
      throw new Error("Unavailable");
    },
  },
  {
    name: "asynchronous provider error",
    provider: async () => {
      throw new Error("Unavailable");
    },
  },
])("fails closed for $name", async ({ provider }) => {
  const { result, threw } = await outcome(key.assertion(), provider);
  expect(threw).toBe(false);
  expect(result === null).toBe(true);
});

const payloadCases = [
  { name: "malformed JSON", payload: () => "{" },
  { name: "null", payload: () => "null" },
  { name: "array", payload: () => "[]" },
  { name: "primitive", payload: () => "true" },
  {
    name: "malformed UTF8",
    payload: () =>
      Buffer.concat([
        Buffer.from(JSON.stringify(claims()).slice(0, -1) + ',"extra":"'),
        Buffer.from([0xff]),
        Buffer.from('"}'),
      ]),
  },
];
for (const field of ["exp", "nbf", "iat"]) {
  payloadCases.push({
    name: `${field} nonfinite`,
    payload: () =>
      JSON.stringify({ ...claims(), [field]: "overflow" }).replace('"overflow"', "1e400"),
  });
}
test.each(payloadCases)("rejects signed payload: $name", async ({ payload }) => {
  const { result, threw } = await outcome(rawAssertion(payload()), () => rawKey.publicKey);
  expect(threw).toBe(false);
  expect(result === null).toBe(true);
});

test("accepts exactly 16 KiB and rejects one byte more before lookup", async () => {
  let token;
  for (let padding = 11000; padding < 12500; padding++) {
    const payload = JSON.stringify({ ...claims(), padding: "x".repeat(padding) });
    // Header whitespace varies the compact length without changing its meaning.
    for (let space = 0; space < 3; space++) {
      const protectedHeader = Buffer.from(JSON.stringify(header) + " ".repeat(space)).toString(
        "base64url",
      );
      if (
        protectedHeader.length + Buffer.from(payload).toString("base64url").length + 344 ===
        16384
      ) {
        token = rawAssertion(payload, protectedHeader);
        break;
      }
    }
    if (token) break;
  }
  expect(typeof token === "string").toBe(true);
  const accepted = await outcome(token, () => rawKey.publicKey);
  expect(accepted.threw).toBe(false);
  expect(accepted.result?.isCurrent()).toBe(true);
  let calls = 0;
  const denied = await outcome(token + "a", () => {
    calls++;
    return rawKey.publicKey;
  });
  expect(denied.threw).toBe(false);
  expect(denied.result === null).toBe(true);
  expect(calls).toBe(0);
});

test("repeated calls repeat signature, identity and provider checks", async () => {
  const token = key.assertion();
  let calls = 0;
  const provider = () => {
    calls++;
    return calls < 3 ? key.publicKey : other.publicKey;
  };
  expect((await outcome(token, provider)).result?.isCurrent()).toBe(true);
  expect((await outcome(token, provider)).result?.isCurrent()).toBe(true);
  expect((await outcome(token, provider)).result === null).toBe(true);
  expect(calls).toBe(3);
  expect((await outcome(undefined)).result === null).toBe(true);
  expect((await outcome(key.assertion({ email: "other@example.test" }))).result === null).toBe(
    true,
  );
});

test.each(["pending", "response"])("rechecks current time after %s work", async (phase) => {
  const child = launch(resolve("tests/fixtures/administrative-verifier-clock.mjs"), [phase], {
    NODE_OPTIONS: `--require=${resolve("tests/fixtures/administrative-transport.cjs")}`,
  });
  const control = controller(child);
  try {
    let message;
    do {
      [message] = await once(child.child, "message");
    } while (!message.verifierReady);
    expect(message.valid).toBe(true);
    await control.advance({ wall: 120000 });
    const completed = once(child.child, "message");
    child.child.send({ verifierRelease: true });
    const [result] = await completed;
    expect(result.valid).toBe(true);
    const ended = await child.done;
    expect(ended.code).toBe(0);
    expect(ended.stdout.length).toBe(0);
    expect(ended.stderr.length).toBe(0);
    expect(control.counts.egress).toBe(0);
  } finally {
    control.close();
    await stop(child);
  }
});

function signatureResult(child) {
  return new Promise((resolveResult, rejectResult) => {
    let acknowledgments = 0;
    const cleanup = () => {
      child.removeListener("message", onMessage);
      child.removeListener("close", onClose);
      child.removeListener("error", onError);
    };
    const onMessage = (message) => {
      if (message?.administrative === "ack" && message.id === "signature-clock") {
        acknowledgments++;
      } else if (message && Object.hasOwn(message, "signatureJobs")) {
        cleanup();
        resolveResult({ message, acknowledgments });
      }
    };
    const onClose = () => {
      cleanup();
      rejectResult(new Error("Signature clock closed before its result"));
    };
    const onError = (error) => {
      cleanup();
      rejectResult(error);
    };
    child.on("message", onMessage);
    child.once("close", onClose);
    child.once("error", onError);
  });
}

test("captures a synchronous signature clock acknowledgment and result", async () => {
  const child = new EventEmitter();
  const completed = signatureResult(child);
  child.emit("message", { administrative: "ack", id: "another-control" });
  child.emit("message", { administrative: "ack", id: "signature-clock" });
  child.emit("message", { signatureJobs: 1 });
  const { message, acknowledgments } = await completed;
  expect(message.signatureJobs).toBe(1);
  expect(acknowledgments).toBe(1);
  expect(child.listenerCount("message")).toBe(0);
  expect(child.listenerCount("close")).toBe(0);
  expect(child.listenerCount("error")).toBe(0);
});

test.each([
  { name: "unexpired positive control", wall: 0, authorized: true },
  { name: "expiry during signature verification", wall: 120000, authorized: false },
])("observes real asynchronous signature work: $name", async ({ wall, authorized }) => {
  const child = launch(
    resolve("tests/fixtures/administrative-verifier-clock.mjs"),
    ["signature", String(wall)],
    { NODE_OPTIONS: `--require=${resolve("tests/fixtures/administrative-transport.cjs")}` },
  );
  const control = controller(child);
  try {
    let message;
    do {
      [message] = await once(child.child, "message");
    } while (!message.verifierReady);
    expect(message.valid).toBe(true);
    const completed = signatureResult(child.child);
    child.child.send({ verifierRelease: true });
    const { message: result, acknowledgments } = await completed;
    expect(result.signatureJobs).toBe(1);
    expect(result.lookupCalls).toBe(1);
    expect(result.ordered).toBe(true);
    expect(acknowledgments).toBe(1);
    expect(result.authorized).toBe(authorized);
    const ended = await child.done;
    expect(ended.code).toBe(0);
    expect(ended.stdout.length).toBe(0);
    expect(ended.stderr.length).toBe(0);
    expect(control.counts.egress).toBe(0);
  } finally {
    control.close();
    await stop(child);
  }
});
