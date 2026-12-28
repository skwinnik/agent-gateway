import { createHash, createPrivateKey, createPublicKey } from "node:crypto";
import * as asn1js from "asn1js";
import { CertificationRequest, Certificate } from "pkijs";

const subtle = globalThis.crypto.subtle;

export type HostKeyAndCsr = Readonly<{ privateKeyPem: string; csrPem: string }>;

export function pemEncode(label: string, der: ArrayBuffer): string {
  const lines = Buffer.from(der)
    .toString("base64")
    .match(/.{1,64}/g);
  if (!lines) throw new Error("Invalid encoding");
  return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----\n`;
}

export function pemDecode(label: string, value: unknown, limit: number): ArrayBuffer {
  if (typeof value !== "string" || Buffer.byteLength(value) > limit) throw new Error("Invalid PEM");
  const normalized = value.replace(/\r\n/g, "\n");
  const match = new RegExp(
    `^-----BEGIN ${label}-----\\n([A-Za-z0-9+/=\\n]+)\\n-----END ${label}-----\\n?$`,
  ).exec(normalized);
  if (!match) throw new Error("Invalid PEM");
  const body = match[1];
  if (!body || body.split("\n").some((line) => line.length > 64 || line.length === 0))
    throw new Error("Invalid PEM");
  const der = Buffer.from(body.replaceAll("\n", ""), "base64");
  if (der.length === 0 || der.toString("base64") !== body.replaceAll("\n", ""))
    throw new Error("Invalid PEM");
  return Uint8Array.from(der).buffer;
}

export function parseCertificate(value: unknown): Certificate {
  const der = pemDecode("CERTIFICATE", value, 12_000);
  const parsed = asn1js.fromBER(der);
  if (
    parsed.offset !== der.byteLength ||
    parsed.offset < 0 ||
    !Buffer.from(parsed.result.toBER(false)).equals(Buffer.from(der))
  )
    throw new Error("Invalid certificate");
  return new Certificate({ schema: parsed.result });
}

export async function createHostKeyAndCsr(): Promise<HostKeyAndCsr> {
  const pair = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ]);
  const keyDer = await subtle.exportKey("pkcs8", pair.privateKey);
  const workingKey = await subtle.importKey(
    "pkcs8",
    keyDer,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  const csr = new CertificationRequest();
  csr.version = 0;
  csr.attributes = [];
  await csr.subjectPublicKeyInfo.importKey(pair.publicKey);
  await csr.sign(workingKey, "SHA-256");
  return {
    privateKeyPem: pemEncode("PRIVATE KEY", keyDer),
    csrPem: pemEncode("CERTIFICATE REQUEST", csr.toSchema(true).toBER(false)),
  };
}

export async function csrFromPrivateKey(privateKeyPem: string): Promise<string> {
  const der = pemDecode("PRIVATE KEY", privateKeyPem, 4_096);
  const privateKey = await subtle.importKey(
    "pkcs8",
    der,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  const spki = createPublicKey(createPrivateKey(privateKeyPem)).export({
    format: "der",
    type: "spki",
  });
  const publicKey = await subtle.importKey(
    "spki",
    spki,
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["verify"],
  );
  const csr = new CertificationRequest();
  csr.version = 0;
  csr.attributes = [];
  await csr.subjectPublicKeyInfo.importKey(publicKey);
  await csr.sign(privateKey, "SHA-256");
  return pemEncode("CERTIFICATE REQUEST", csr.toSchema(true).toBER(false));
}

export function sha256Hex(bytes: ArrayBuffer): string {
  return createHash("sha256").update(Buffer.from(bytes)).digest("hex");
}
