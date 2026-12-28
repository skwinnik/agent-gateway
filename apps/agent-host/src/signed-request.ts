import { createPrivateKey, randomBytes, X509Certificate } from "node:crypto";
import { openStore } from "@agent-gateway/process-storage";
import { parseEnrollmentOrigin, verifyEnrollment } from "./enrollment-client.ts";
import { pemDecode } from "./host-identity.ts";
import { proxyHeadersForRequest } from "./proxy-headers.ts";
import type { ProxyHeaderConfig } from "./proxy-headers.ts";
import { signAgentRequest } from "./agent-signing.ts";
import type { AgentRequestKind } from "./agent-signing.ts";

const targets: Readonly<Record<AgentRequestKind, string>> = {
  upgrade: "/api/agent/tunnel",
  event: "/api/agent/events",
};
const headerLimit = 8 * 1024;
const bodyLimit = 64 * 1024;
const token = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const protectedNames = new Set([
  "host",
  "signature",
  "signature-input",
  "content-digest",
  "digest",
  "content-length",
  "content-type",
  "transfer-encoding",
  "connection",
  "upgrade",
  "te",
  "trailer",
  "expect",
  "keep-alive",
  "origin",
  "authorization",
  "forwarded",
]);

export type PreparedSignedRequest = Readonly<{
  kind: AgentRequestKind;
  method: "GET" | "POST";
  target: string;
  protocol: "https:";
  hostname: string;
  port: 443;
  headers: Readonly<Record<string, string>>;
  credentialExpiresAt: number;
  followRedirects: false;
  body: Uint8Array | undefined;
}>;

export type PrepareSignedRequestInput = Readonly<{
  stateDir: string;
  kind: AgentRequestKind;
  requestUrl: string;
  proxyConfig?: ProxyHeaderConfig;
  body?: Uint8Array;
}>;

function unavailable(): never {
  throw new Error("Signed agent request unavailable");
}

function addHeader(headers: Record<string, string>, name: string, value: string): void {
  if (!token.test(name) || !/^[\x20-\x7e]+$/.test(value) || value.length === 0) unavailable();
  const lower = name.toLowerCase();
  if (Object.keys(headers).some((existing) => existing.toLowerCase() === lower)) unavailable();
  headers[name] = value;
}

export function checkSignedHeaderSize(headers: Readonly<Record<string, string>>): void {
  let bytes = 2;
  for (const [name, value] of Object.entries(headers)) {
    bytes += Buffer.byteLength(name) + 2 + Buffer.byteLength(value) + 2;
    if (bytes > headerLimit) unavailable();
  }
}

async function prepare(
  input: PrepareSignedRequestInput,
  completeHandshake: boolean,
): Promise<PreparedSignedRequest> {
  try {
    const kind = input.kind;
    const requestUrl = input.requestUrl;
    const proxyConfig =
      input.proxyConfig === undefined
        ? undefined
        : {
            origin: input.proxyConfig.origin,
            httpHeaders: { ...input.proxyConfig.httpHeaders },
          };
    if (kind !== "upgrade" && kind !== "event") unavailable();
    if (kind === "upgrade" ? input.body !== undefined : !(input.body instanceof Uint8Array))
      unavailable();
    if (input.body && input.body.byteLength > bodyLimit) unavailable();
    const savedBody = input.body === undefined ? undefined : Uint8Array.from(input.body);
    const target = targets[kind];
    const url = new URL(requestUrl);
    if (
      url.username ||
      url.password ||
      url.protocol !== "https:" ||
      url.port !== "" ||
      url.pathname !== target ||
      url.search !== "" ||
      url.hash !== ""
    )
      unavailable();
    const store = openStore({ role: "agent-host", stateDir: input.stateDir });
    const identity = (() => {
      try {
        return store.transaction((tx) => tx.readHostIdentity());
      } finally {
        store.close();
      }
    })();
    if (!identity || identity.state !== "enrolled") unavailable();
    if (
      parseEnrollmentOrigin(identity.origin) !== identity.origin ||
      url.origin !== identity.origin ||
      requestUrl !== `${identity.origin}${target}`
    )
      unavailable();
    const verified = await verifyEnrollment(
      {
        agentId: identity.agentId,
        certificatePem: identity.certificatePem,
        issuerCertificatePem: identity.issuerCertificatePem,
      },
      identity.privateKeyPem,
    );
    if (
      verified.agentId !== identity.agentId ||
      verified.issuerFingerprint !== identity.issuerFingerprint
    )
      unavailable();
    const proxy = proxyHeadersForRequest(proxyConfig, requestUrl, identity.origin);
    const created = Math.floor(Date.now() / 1000);
    const nonce = randomBytes(32).toString("base64url");
    const signed = await signAgentRequest({
      kind,
      authority: url.hostname,
      certificateDer: new Uint8Array(pemDecode("CERTIFICATE", identity.certificatePem, 12_000)),
      privateKey: createPrivateKey(identity.privateKeyPem),
      nonce,
      created,
      expires: created + 300,
      ...(savedBody === undefined ? {} : { body: savedBody }),
    });
    const headers: Record<string, string> = Object.create(null);
    for (const [name, value] of Object.entries(proxy)) {
      const lower = name.toLowerCase();
      if (
        protectedNames.has(lower) ||
        lower.startsWith("sec-websocket-") ||
        lower.startsWith("x-forwarded-")
      )
        unavailable();
      addHeader(headers, name, value);
    }
    for (const field of signed) addHeader(headers, field.name, field.value);
    if (kind === "upgrade" && completeHandshake) {
      addHeader(headers, "connection", "Upgrade");
      addHeader(headers, "upgrade", "websocket");
      addHeader(headers, "sec-websocket-version", "13");
      addHeader(headers, "sec-websocket-key", randomBytes(16).toString("base64"));
    } else if (kind === "event") {
      addHeader(headers, "content-length", String(savedBody?.byteLength ?? 0));
    }
    checkSignedHeaderSize(headers);
    const result = {
      kind,
      method: kind === "upgrade" ? "GET" : "POST",
      target,
      protocol: "https:",
      hostname: url.hostname,
      port: 443,
      headers: Object.freeze(headers),
      credentialExpiresAt: new X509Certificate(identity.certificatePem).validToDate.getTime(),
      followRedirects: false,
      get body() {
        return savedBody === undefined ? undefined : Uint8Array.from(savedBody);
      },
    } as const;
    return Object.freeze(result);
  } catch {
    unavailable();
  }
}

// Existing consumers retain a complete standalone HTTP upgrade request.
export function prepareSignedRequest(
  input: PrepareSignedRequestInput,
): Promise<PreparedSignedRequest> {
  return prepare(input, true);
}

// ws alone generates handshake fields. The adapter checks its actual final
// headers before sending, including the generated key and version.
export function prepareTunnelRequest(
  input: Omit<PrepareSignedRequestInput, "kind" | "body">,
): Promise<PreparedSignedRequest> {
  return prepare({ ...input, kind: "upgrade" }, false);
}
