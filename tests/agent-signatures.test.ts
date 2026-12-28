/// <reference types="node" />
import { createHash, createPrivateKey, randomBytes, X509Certificate } from "node:crypto";
import { expect, test } from "vite-plus/test";
import { certificateFixture } from "../apps/agent-host/src/synthetic-certificate.test-fixture.ts";
import { signAgentRequest } from "../apps/agent-host/src/agent-signing.ts";
import { verifyAgentRequest } from "../apps/gateway/src/agent-verification.ts";

test("Agent Host signatures interoperate with Gateway verification for upgrade and event", async () => {
  const fixture = await certificateFixture();
  const certificate = new X509Certificate(fixture.response.certificatePem);
  const keyid = createHash("sha256").update(certificate.raw).digest("hex");
  const authority = "agent.example.test";
  const body = Buffer.from("synthetic event bytes");
  for (const kind of ["upgrade", "event"] as const) {
    const nonce = randomBytes(32).toString("base64url");
    const headers = await signAgentRequest({
      kind,
      authority,
      certificateDer: certificate.raw,
      privateKey: createPrivateKey(fixture.privateKeyPem),
      nonce,
      created: 1_800_000_000,
      expires: 1_800_000_300,
      ...(kind === "event" ? { body } : {}),
    });
    const request = {
      kind,
      method: kind === "event" ? "POST" : "GET",
      target: kind === "event" ? "/api/agent/events" : "/api/agent/tunnel",
      authority,
      headers,
      ...(kind === "event" ? { body } : {}),
      now: 1_800_000_000,
      resolvePublicKey: (candidate: string) =>
        candidate === keyid ? certificate.publicKey : undefined,
    };
    expect(await verifyAgentRequest(request)).toEqual({
      keyid,
      nonce,
      created: 1_800_000_000,
      expires: 1_800_000_300,
    });
    expect(
      await verifyAgentRequest({
        ...request,
        ...(kind === "event"
          ? { body: Buffer.from("tampered") }
          : { authority: "other.example.test" }),
      }),
    ).toBeNull();
  }
});
