import { createPrivateKey, generateKeyPairSync, randomBytes, X509Certificate } from "node:crypto";
import { expect, test } from "vite-plus/test";
import { certificateFingerprint, signAgentRequest } from "./agent-signing.ts";
import { certificateFixture } from "./synthetic-certificate.test-fixture.ts";

test("host signs upgrade and exact event bytes with a registered P-256 certificate", async () => {
  const fixture = await certificateFixture();
  const certificateDer = new X509Certificate(fixture.response.certificatePem).raw;
  const common = {
    authority: "agent.example.test",
    privateKey: createPrivateKey(fixture.privateKeyPem),
    certificateDer,
    nonce: randomBytes(32).toString("base64url"),
    created: 1_800_000_000,
    expires: 1_800_000_300,
  };
  const upgrade = await signAgentRequest({ ...common, kind: "upgrade" });
  expect(upgrade.map((field) => field.name)).toEqual(["host", "signature-input", "signature"]);
  expect(upgrade.find((field) => field.name === "signature-input")?.value).toContain(
    certificateFingerprint(certificateDer),
  );
  const event = await signAgentRequest({ ...common, kind: "event", body: Buffer.from("event") });
  expect(event.map((field) => field.name)).toEqual([
    "host",
    "content-digest",
    "signature-input",
    "signature",
  ]);
  expect(event.find((field) => field.name === "content-digest")?.value).toMatch(
    /^sha-256=:[A-Za-z0-9+/]{43}=:/,
  );
});

test("signing rejects malformed authority, nonce, time and missing event bytes", async () => {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const valid = {
    kind: "upgrade" as const,
    authority: "agent.example.test",
    privateKey,
    certificateDer: new Uint8Array(),
    nonce: randomBytes(32).toString("base64url"),
    created: 1_800_000_000,
    expires: 1_800_000_300,
  };
  await expect(signAgentRequest({ ...valid, nonce: "short" })).rejects.toThrow(
    "Invalid agent signature input",
  );
  await expect(signAgentRequest({ ...valid, expires: valid.created + 301 })).rejects.toThrow(
    "Invalid agent signature input",
  );
  await expect(signAgentRequest({ ...valid, body: new Uint8Array() })).rejects.toThrow(
    "Invalid agent signature input",
  );
  await expect(signAgentRequest({ ...valid, kind: "event" })).rejects.toThrow(
    "Invalid agent signature input",
  );
  expect(() => certificateFingerprint(new Uint8Array())).toThrow("Certificate DER is required");
});
