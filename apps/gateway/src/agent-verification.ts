import { createHash, timingSafeEqual, verify } from "node:crypto";
import { isIP } from "node:net";
import type { KeyObject } from "node:crypto";
import { verifySignature } from "http-message-sig";
import type { RequestDescriptor, UntrustedSignatureCandidate } from "http-message-sig";
import { parseDictionary } from "structured-headers";

export type AgentRequestKind = "upgrade" | "event";
export type AgentHeader = Readonly<{ name: string; value: string }>;
export type AgentProof = Readonly<{
  keyid: string;
  nonce: string;
  /** Unix time in seconds. */
  created: number;
  /** Unix time in seconds. */
  expires: number;
}>;
export type VerifyAgentRequest = Readonly<{
  kind: AgentRequestKind;
  method: string;
  target: string;
  authority: string;
  headers: readonly AgentHeader[];
  body?: Uint8Array;
  /** Unix time in seconds. */
  now: number;
  resolvePublicKey: (keyid: string) => KeyObject | undefined | Promise<KeyObject | undefined>;
}>;

const algorithm = "ecdsa-p256-sha256";
const parameterNames = ["alg", "created", "expires", "keyid", "nonce"];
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

function validHeaders(value: readonly AgentHeader[]): boolean {
  return (
    Array.isArray(value) &&
    value.every(
      (field) =>
        field !== null &&
        typeof field === "object" &&
        typeof field.name === "string" &&
        /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(field.name) &&
        typeof field.value === "string",
    )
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

function oneHeader(fields: readonly AgentHeader[], name: string): string | undefined {
  const found = fields.filter((field) => field.name.toLowerCase() === name);
  return found.length === 1 ? found[0]?.value : undefined;
}

function oneAgentDictionary(value: string, input: boolean): boolean {
  // A dictionary parser can normalize duplicate members or parameters. Reject
  // those spellings before allowing it to interpret the structured fields.
  if (value.includes(",")) return false;
  if (input) {
    const names = [...value.matchAll(/;([a-z][a-z0-9_-]*)/g)].map((match) => match[1]);
    if (
      names.length !== parameterNames.length ||
      new Set(names).size !== parameterNames.length ||
      names.some((name) => !parameterNames.includes(name))
    )
      return false;
  } else if (!/^agent=:[A-Za-z0-9+/]{86}==:$/.test(value)) {
    return false;
  }
  try {
    const dictionary = parseDictionary(value);
    return dictionary.size === 1 && dictionary.has("agent");
  } catch {
    return false;
  }
}

function validCandidate(
  candidate: UntrustedSignatureCandidate,
  kind: AgentRequestKind,
  now: number,
): candidate is UntrustedSignatureCandidate {
  const { parameters } = candidate;
  return (
    candidate.label === "agent" &&
    candidate.algorithm === algorithm &&
    parameters.alg === algorithm &&
    typeof parameters.keyid === "string" &&
    /^[a-f0-9]{64}$/.test(parameters.keyid) &&
    validNonce(parameters.nonce) &&
    validTimes(parameters.created, parameters.expires, now) &&
    Object.keys(parameters).length === parameterNames.length &&
    Object.keys(parameters).every((name) => parameterNames.includes(name)) &&
    candidate.components.length === components(kind).length &&
    candidate.components.every(
      (part, index) =>
        part.name === components(kind)[index] && Object.keys(part.parameters).length === 0,
    )
  );
}

export async function verifyAgentRequest(input: VerifyAgentRequest): Promise<AgentProof | null> {
  const selectedRoute = route(input.kind);
  if (
    (input.kind !== "upgrade" && input.kind !== "event") ||
    !canonicalAuthority(input.authority) ||
    !validHeaders(input.headers) ||
    input.method !== selectedRoute.method ||
    input.target !== selectedRoute.target ||
    !Number.isSafeInteger(input.now) ||
    oneHeader(input.headers, "host") !== input.authority ||
    (input.kind === "event" ? !(input.body instanceof Uint8Array) : input.body !== undefined)
  )
    return null;
  const signature = oneHeader(input.headers, "signature");
  const signatureInput = oneHeader(input.headers, "signature-input");
  if (
    signature === undefined ||
    signatureInput === undefined ||
    !oneAgentDictionary(signature, false) ||
    !oneAgentDictionary(signatureInput, true)
  )
    return null;
  const suppliedDigest = oneHeader(input.headers, "content-digest");
  if (input.kind === "event") {
    if (
      suppliedDigest === undefined ||
      !/^sha-256=:[A-Za-z0-9+/]{43}=:$/.test(suppliedDigest) ||
      input.body === undefined
    )
      return null;
    const expected = Buffer.from(digest(input.body));
    const actual = Buffer.from(suppliedDigest);
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  } else if (
    suppliedDigest !== undefined ||
    input.headers.some((field) => field.name.toLowerCase() === "content-digest")
  ) {
    return null;
  }
  try {
    const checked = await verifySignature(
      descriptor(input.method, input.authority, input.target, input.headers),
      {
        label: "agent",
        policy: {
          algorithms: [algorithm],
          requiredComponents: components(input.kind),
          requiredParameters: parameterNames,
          now: input.now,
          maxAge: 300,
          clockSkew: 30,
        },
        resolveVerifier: async (candidate) => {
          if (!validCandidate(candidate, input.kind, input.now))
            throw new Error("Invalid agent profile");
          const keyid = candidate.parameters.keyid;
          if (typeof keyid !== "string") throw new Error("Missing key identifier");
          const key = await input.resolvePublicKey(keyid);
          if (key === undefined || !p256(key, "public")) throw new Error("Unknown agent key");
          return {
            algorithm,
            verify: (data: Uint8Array, value: Uint8Array) =>
              verify("sha256", data, { key, dsaEncoding: "ieee-p1363" }, value),
          };
        },
      },
    );
    const { keyid, nonce, created, expires } = checked.parameters;
    if (
      typeof keyid !== "string" ||
      typeof nonce !== "string" ||
      typeof created !== "number" ||
      typeof expires !== "number"
    )
      return null;
    return { keyid, nonce, created, expires };
  } catch {
    return null;
  }
}
