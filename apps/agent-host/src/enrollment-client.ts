import { request } from "node:https";
import type { ClientRequest } from "node:http";
import { isIP, type LookupFunction } from "node:net";
import { createPrivateKey, createPublicKey, X509Certificate } from "node:crypto";
import * as asn1js from "asn1js";
import { BasicConstraints, ExtKeyUsage, GeneralNames } from "pkijs";
import { parseCertificate, pemDecode, sha256Hex } from "./host-identity.ts";
import { proxyHeadersForRequest } from "./proxy-headers.ts";
import type { ProxyHeaderConfig } from "./proxy-headers.ts";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const dnsLabelPattern = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const ecOid = "1.2.840.10045.2.1";
const p256Oid = "1.2.840.10045.3.1.7";
const ecdsaSha256Oid = "1.2.840.10045.4.3.2";

export type EnrollmentLink = Readonly<{ origin: string; token: string }>;
export type EnrollmentResponse = Readonly<{
  agentId: string;
  certificatePem: string;
  issuerCertificatePem: string;
}>;
export type VerifiedEnrollment = EnrollmentResponse & Readonly<{ issuerFingerprint: string }>;

export function parseEnrollmentOrigin(origin: string): string {
  if (typeof origin !== "string") throw new Error("Invalid enrollment origin");
  const match = /^https:\/\/([^/:?#]+)$/.exec(origin);
  if (
    !match ||
    match[1].length > 253 ||
    match[1] !== match[1].toLowerCase() ||
    isIP(match[1]) !== 0 ||
    !match[1].split(".").every((label) => dnsLabelPattern.test(label))
  )
    throw new Error("Invalid enrollment origin");
  const parsed = new URL(origin);
  if (parsed.origin !== origin || parsed.hostname !== match[1] || isIP(parsed.hostname) !== 0)
    throw new Error("Invalid enrollment origin");
  return origin;
}

export function parseEnrollmentLink(input: string): EnrollmentLink {
  if (typeof input !== "string" || input.length > 2048 || input.trim() !== input)
    throw new Error("Invalid enrollment link");
  const marker = "/connect#";
  const at = input.indexOf(marker);
  if (at < 0 || input.indexOf(marker, at + 1) >= 0) throw new Error("Invalid enrollment link");
  const origin = input.slice(0, at);
  const token = input.slice(at + marker.length);
  if (
    !tokenPattern.test(token) ||
    Buffer.from(token, "base64url").length !== 32 ||
    Buffer.from(token, "base64url").toString("base64url") !== token
  )
    throw new Error("Invalid enrollment link");
  parseEnrollmentOrigin(origin);
  return { origin, token };
}

function exactRecord(value: unknown, keys: string[]): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

function parseRegistrationResponse(bytes: Buffer): EnrollmentResponse {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const fields: Record<string, string> = Object.create(null);
  const pair = /\s*("(?:\\.|[^"\\])*")\s*:\s*("(?:\\.|[^"\\])*")\s*/y;
  let at = 0;
  if (text[at++] !== "{") throw new Error("Enrollment unavailable");
  for (let count = 0; count < 3; count++) {
    pair.lastIndex = at;
    const match = pair.exec(text);
    if (!match) throw new Error("Enrollment unavailable");
    const key: unknown = JSON.parse(match[1]);
    const value: unknown = JSON.parse(match[2]);
    if (typeof key !== "string" || typeof value !== "string" || Object.hasOwn(fields, key))
      throw new Error("Enrollment unavailable");
    fields[key] = value;
    at = pair.lastIndex;
    if (count < 2 && text[at++] !== ",") throw new Error("Enrollment unavailable");
  }
  if (text[at++] !== "}" || text.slice(at).trim() !== "") throw new Error("Enrollment unavailable");
  if (
    !exactRecord(fields, ["agentId", "certificatePem", "issuerCertificatePem"]) ||
    !uuid.test(fields.agentId)
  )
    throw new Error("Enrollment unavailable");
  return {
    agentId: fields.agentId,
    certificatePem: fields.certificatePem,
    issuerCertificatePem: fields.issuerCertificatePem,
  };
}

export async function register(
  link: EnrollmentLink,
  csrPem: string,
  proxyConfig?: ProxyHeaderConfig,
): Promise<EnrollmentResponse> {
  return registrationRequest(link, csrPem, 443, undefined, undefined, proxyConfig);
}

// The CLI always uses port 443 and native DNS. Tests redirect only the TCP dial
// while keeping the original HTTPS hostname, SNI and certificate verification.
export async function registrationRequest(
  link: EnrollmentLink,
  csrPem: string,
  tcpPort: number,
  lookup?: LookupFunction,
  ca?: string,
  proxyConfig?: ProxyHeaderConfig,
): Promise<EnrollmentResponse> {
  const proxyHeaders = proxyHeadersForRequest(proxyConfig, `${link.origin}/api/agent/register`);
  const body = JSON.stringify({ token: link.token, csrPem });
  if (Buffer.byteLength(body) > 8192) throw new Error("Enrollment unavailable");
  const origin = new URL(link.origin);
  return await new Promise<EnrollmentResponse>((resolve, reject) => {
    let req: ClientRequest | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let settled = false;
    function fail(): void {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      req?.destroy();
      reject(new Error("Enrollment unavailable"));
    }
    function succeed(value: EnrollmentResponse): void {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      req?.destroy();
      resolve(value);
    }
    req = request(
      {
        protocol: "https:",
        hostname: origin.hostname,
        port: tcpPort,
        lookup,
        ca,
        rejectUnauthorized: true,
        path: "/api/agent/register",
        method: "POST",
        headers: {
          host: origin.host,
          "content-type": "application/json",
          "content-length": Buffer.byteLength(body),
          accept: "application/json",
          ...proxyHeaders,
        },
        maxHeaderSize: 4096,
      },
      (response) => {
        response.on("error", fail);
        response.on("aborted", fail);
        response.on("close", () => {
          if (!response.complete) fail();
        });
        if (
          response.statusCode !== 201 ||
          (response.headers["content-type"] !== "application/json" &&
            response.headers["content-type"] !== "application/json; charset=utf-8") ||
          response.headers["content-encoding"] !== undefined
        ) {
          response.destroy();
          fail();
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > 16_384) {
            fail();
            return;
          }
          chunks.push(chunk);
        });
        response.on("end", () => {
          try {
            succeed(parseRegistrationResponse(Buffer.concat(chunks)));
          } catch {
            fail();
          }
        });
      },
    );
    req.on("error", fail);
    req.on("upgrade", (_response, socket) => {
      socket.destroy();
      fail();
    });
    timer = setTimeout(fail, 5000);
    try {
      req.end(body);
    } catch {
      fail();
    }
  });
}

function extension(cert: ReturnType<typeof parseCertificate>, oid: string, critical: boolean) {
  const matches = cert.extensions?.filter((item) => item.extnID === oid) ?? [];
  if (matches.length !== 1 || matches[0].critical !== critical)
    throw new Error("Invalid enrollment certificate");
  return matches[0];
}

function derValue(ext: ReturnType<typeof extension>): asn1js.AsnType {
  const bytes = ext.extnValue.valueBlock.valueHexView;
  const parsed = asn1js.fromBER(bytes);
  if (parsed.offset !== bytes.length || parsed.offset < 0)
    throw new Error("Invalid enrollment certificate");
  return parsed.result;
}

function commonName(cert: ReturnType<typeof parseCertificate>): string {
  const names = cert.subject.typesAndValues;
  if (names.length !== 1 || names[0].type !== "2.5.4.3")
    throw new Error("Invalid enrollment certificate");
  const value = names[0].value;
  if (!(value instanceof asn1js.Utf8String) && !(value instanceof asn1js.PrintableString))
    throw new Error("Invalid enrollment certificate");
  return value.valueBlock.value;
}

function p256(cert: ReturnType<typeof parseCertificate>): boolean {
  const algorithm = cert.subjectPublicKeyInfo.algorithm;
  return (
    algorithm.algorithmId === ecOid &&
    algorithm.algorithmParams instanceof asn1js.ObjectIdentifier &&
    algorithm.algorithmParams.valueBlock.toString() === p256Oid
  );
}

export async function verifyEnrollment(
  response: EnrollmentResponse,
  privateKeyPem: string,
  now = Date.now(),
): Promise<VerifiedEnrollment> {
  if (!uuid.test(response.agentId)) throw new Error("Invalid enrollment certificate");
  const leaf = parseCertificate(response.certificatePem);
  const issuer = parseCertificate(response.issuerCertificatePem);
  const issuerDer = pemDecode("CERTIFICATE", response.issuerCertificatePem, 12_000);
  const key = createPrivateKey(privateKeyPem);
  const expectedSpki = createPublicKey(key).export({ format: "der", type: "spki" });
  const actualSpki = Buffer.from(leaf.subjectPublicKeyInfo.toSchema().toBER(false));
  if (
    leaf.version !== 2 ||
    issuer.version !== 2 ||
    !actualSpki.equals(expectedSpki) ||
    !p256(leaf) ||
    !p256(issuer) ||
    leaf.signatureAlgorithm.algorithmId !== ecdsaSha256Oid ||
    issuer.signatureAlgorithm.algorithmId !== ecdsaSha256Oid ||
    leaf.signature.algorithmId !== ecdsaSha256Oid ||
    issuer.signature.algorithmId !== ecdsaSha256Oid ||
    !leaf.issuer.isEqual(issuer.subject) ||
    !issuer.issuer.isEqual(issuer.subject) ||
    commonName(issuer) !== "Agent Gateway Enrollment CA" ||
    commonName(leaf) !== response.agentId ||
    !(await issuer.verify()) ||
    !(await leaf.verify(issuer))
  )
    throw new Error("Invalid enrollment certificate");
  if (
    issuer.notBefore.value.getTime() > now ||
    issuer.notAfter.value.getTime() <= now ||
    issuer.notAfter.value.getTime() <= issuer.notBefore.value.getTime() ||
    leaf.notBefore.value.getTime() > now ||
    leaf.notAfter.value.getTime() <= now ||
    leaf.notBefore.value.getTime() < issuer.notBefore.value.getTime() ||
    leaf.notAfter.value.getTime() <= leaf.notBefore.value.getTime() ||
    leaf.notAfter.value.getTime() > issuer.notAfter.value.getTime()
  )
    throw new Error("Invalid enrollment certificate");
  const ca = new BasicConstraints({ schema: derValue(extension(issuer, "2.5.29.19", true)) });
  const leafCa = new BasicConstraints({ schema: derValue(extension(leaf, "2.5.29.19", true)) });
  if (!ca.cA || ca.pathLenConstraint !== 0 || leafCa.cA)
    throw new Error("Invalid enrollment certificate");
  const issuerUsage = derValue(extension(issuer, "2.5.29.15", true));
  const leafUsage = derValue(extension(leaf, "2.5.29.15", true));
  if (
    !(issuerUsage instanceof asn1js.BitString) ||
    !(leafUsage instanceof asn1js.BitString) ||
    !Buffer.from(issuerUsage.valueBlock.valueHexView).equals(Buffer.from([0x04])) ||
    !Buffer.from(leafUsage.valueBlock.valueHexView).equals(Buffer.from([0x80]))
  )
    throw new Error("Invalid enrollment certificate");
  const eku = new ExtKeyUsage({ schema: derValue(extension(leaf, "2.5.29.37", false)) });
  const san = new GeneralNames({ schema: derValue(extension(leaf, "2.5.29.17", false)) });
  if (
    eku.keyPurposes.length !== 1 ||
    eku.keyPurposes[0] !== "1.3.6.1.5.5.7.3.2" ||
    san.names.length !== 1 ||
    san.names[0].type !== 6 ||
    san.names[0].value !== `urn:agent-gateway:agent:${response.agentId}` ||
    leaf.extensions?.length !== 4 ||
    issuer.extensions?.length !== 2
  )
    throw new Error("Invalid enrollment certificate");
  const nodeLeaf = new X509Certificate(response.certificatePem);
  if (!nodeLeaf.checkPrivateKey(key)) throw new Error("Invalid enrollment certificate");
  return {
    agentId: response.agentId,
    certificatePem: response.certificatePem.replace(/\r\n/g, "\n"),
    issuerCertificatePem: response.issuerCertificatePem.replace(/\r\n/g, "\n"),
    issuerFingerprint: sha256Hex(issuerDer),
  };
}
