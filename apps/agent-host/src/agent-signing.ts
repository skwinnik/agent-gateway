import { createHash, createPublicKey, sign, X509Certificate } from "node:crypto";
import { isIP } from "node:net";
import type { KeyObject } from "node:crypto";
import { createSignature } from "http-message-sig";
import type { RequestDescriptor } from "http-message-sig";

export type AgentRequestKind = "upgrade" | "event";
export type AgentHeader = Readonly<{ name: string; value: string }>;
export type AgentProof = Readonly<{
  keyid: string;
  nonce: string;
  created: number;
  expires: number;
}>;
export type SignAgentRequest = Readonly<{
  kind: AgentRequestKind;
  authority: string;
  certificateDer: Uint8Array;
  privateKey: KeyObject;
  nonce: string;
  /** Unix time in seconds. */
  created: number;
  /** Unix time in seconds. */
  expires: number;
  body?: Uint8Array;
}>;
const algorithm = "ecdsa-p256-sha256";
const tunnelPath = "/api/agent/tunnel";
const eventPath = "/api/agent/events";

function components(kind: AgentRequestKind): readonly string[] {
  return kind === "event"
    ? ["@method", "@authority", "@path", "content-digest"]
    : ["@method", "@authority", "@path"];
}

function route(kind: AgentRequestKind): Readonly<{ method: string; target: string }> {
  return kind === "event"
    ? { method: "POST", target: eventPath }
    : { method: "GET", target: tunnelPath };
}

function canonicalAuthority(value: string): boolean {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 253 &&
    value === value.toLowerCase() &&
    isIP(value) === 0 &&
    value.split(".").every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
  );
}

function validNonce(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[A-Za-z0-9_-]{43}$/.test(value) &&
    Buffer.from(value, "base64url").length === 32 &&
    Buffer.from(value, "base64url").toString("base64url") === value
  );
}

function validTimes(created: unknown, expires: unknown, now?: number): created is number {
  if (
    typeof created !== "number" ||
    typeof expires !== "number" ||
    !Number.isSafeInteger(created) ||
    !Number.isSafeInteger(expires) ||
    expires <= created ||
    expires - created > 300
  )
    return false;
  return now === undefined || (created >= now - 300 && created <= now + 30 && expires > now);
}

function p256(key: KeyObject, kind: "private" | "public"): boolean {
  return (
    key.type === kind &&
    key.asymmetricKeyType === "ec" &&
    key.asymmetricKeyDetails?.namedCurve === "prime256v1"
  );
}

function digest(body: Uint8Array): string {
  return `sha-256=:${createHash("sha256").update(body).digest("base64")}:`;
}

function descriptor(
  method: string,
  authority: string,
  target: string,
  fields: readonly AgentHeader[],
): RequestDescriptor {
  return {
    kind: "request",
    method,
    targetUri: `https://${authority}${target}`,
    requestTarget: target,
    fields,
  };
}

export function certificateFingerprint(certificateDer: Uint8Array): string {
  if (certificateDer.length === 0) throw new Error("Certificate DER is required");
  const parsed = new X509Certificate(certificateDer);
  if (!parsed.raw.equals(certificateDer)) throw new Error("Certificate must use DER encoding");
  return createHash("sha256").update(certificateDer).digest("hex");
}

export async function signAgentRequest(input: SignAgentRequest): Promise<readonly AgentHeader[]> {
  if (
    (input.kind !== "upgrade" && input.kind !== "event") ||
    !canonicalAuthority(input.authority) ||
    !p256(input.privateKey, "private") ||
    !validNonce(input.nonce) ||
    !validTimes(input.created, input.expires) ||
    (input.kind === "event" ? !(input.body instanceof Uint8Array) : input.body !== undefined)
  )
    throw new Error("Invalid agent signature input");
  const certificate = new X509Certificate(input.certificateDer);
  if (
    !certificate.raw.equals(input.certificateDer) ||
    !certificate.publicKey
      .export({ type: "spki", format: "der" })
      .equals(createPublicKey(input.privateKey).export({ type: "spki", format: "der" }))
  )
    throw new Error("Certificate and signing key differ");
  const fields: AgentHeader[] = [{ name: "host", value: input.authority }];
  if (input.kind === "event" && input.body !== undefined) {
    fields.push({ name: "content-digest", value: digest(input.body) });
  }
  const selectedRoute = route(input.kind);
  const proof = await createSignature(
    descriptor(selectedRoute.method, input.authority, selectedRoute.target, fields),
    {
      label: "agent",
      components: components(input.kind),
      parameters: {
        alg: algorithm,
        created: input.created,
        expires: input.expires,
        keyid: certificateFingerprint(input.certificateDer),
        nonce: input.nonce,
      },
      signer: {
        algorithm,
        sign: (data) => sign("sha256", data, { key: input.privateKey, dsaEncoding: "ieee-p1363" }),
      },
    },
  );
  return [
    ...fields,
    { name: "signature-input", value: proof.signatureInput },
    { name: "signature", value: proof.signature },
  ];
}
