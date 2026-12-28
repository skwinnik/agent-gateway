import { createHash, randomBytes, randomUUID, X509Certificate } from "node:crypto";
import type { KeyObject } from "node:crypto";
import * as asn1js from "asn1js";
import {
  AltName,
  AttributeTypeAndValue,
  BasicConstraints,
  Certificate,
  CertificationRequest,
  ExtKeyUsage,
  Extension,
  GeneralName,
  RelativeDistinguishedNames,
  Time,
} from "pkijs";

export type IssuerState = { privateKeyPem: string; issuerCertificatePem: string };
export type PreparedEnrollment = {
  tokenDigest: string;
  agentId: string;
  spkiSha256: string;
  certificatePem: string;
  issuerCertificatePem: string;
  expiresAt: number;
};
const ec: EcKeyGenParams = { name: "ECDSA", namedCurve: "P-256" };
const sigOid = "1.2.840.10045.4.3.2";
const ecOid = "1.2.840.10045.2.1";
const curveOid = "1.2.840.10045.3.1.7";
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

function pem(label: string, bytes: ArrayBuffer | Uint8Array): string {
  const body = Buffer.from(bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : bytes)
    .toString("base64")
    .match(/.{1,64}/g)
    ?.join("\n");
  if (!body) throw new Error("Invalid certificate material");
  return `-----BEGIN ${label}-----\n${body}\n-----END ${label}-----\n`;
}
function decodePem(label: string, input: string): Uint8Array {
  const normalized = input.replaceAll("\r\n", "\n");
  const match = new RegExp(
    `^-----BEGIN ${label}-----\\n([A-Za-z0-9+/=\\n]+)\\n-----END ${label}-----\\n?$`,
  ).exec(normalized);
  if (!match) throw new Error("Invalid certificate material");
  const base64 = match[1].replaceAll("\n", "");
  const bytes = Buffer.from(base64, "base64");
  if (!bytes.length || bytes.toString("base64") !== base64)
    throw new Error("Invalid certificate material");
  return bytes;
}
function schema(bytes: Uint8Array): asn1js.AsnType {
  const parsed = asn1js.fromBER(bytes);
  if (parsed.offset !== bytes.length) throw new Error("Invalid certificate material");
  return parsed.result;
}
function certificate(input: string): Certificate {
  const bytes = decodePem("CERTIFICATE", input);
  const cert = new Certificate({ schema: schema(bytes) });
  if (!Buffer.from(cert.toSchema(true).toBER()).equals(Buffer.from(bytes)))
    throw new Error("Noncanonical certificate");
  return cert;
}
function extension(oid: string, critical: boolean, value: asn1js.AsnType): Extension {
  return new Extension({ extnID: oid, critical, extnValue: value.toBER() });
}
function named(name: string): RelativeDistinguishedNames {
  return new RelativeDistinguishedNames({
    typesAndValues: [
      new AttributeTypeAndValue({ type: "2.5.4.3", value: new asn1js.Utf8String({ value: name }) }),
    ],
  });
}
function serial(): asn1js.Integer {
  const bytes = randomBytes(16);
  bytes[0] &= 0x7f;
  bytes[0] |= 0x01;
  return new asn1js.Integer({ valueHex: bytes });
}
function digest(bytes: ArrayBuffer | Uint8Array): string {
  return createHash("sha256")
    .update(Buffer.from(bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : bytes))
    .digest("hex");
}
function find(cert: Certificate, oid: string): Extension | undefined {
  return cert.extensions?.find((item) => item.extnID === oid);
}
function extensionSchema(ext: Extension): asn1js.AsnType {
  return schema(new Uint8Array(ext.extnValue.valueBlock.valueHexView));
}
function hasEcP256(info: CertificationRequest["subjectPublicKeyInfo"]): boolean {
  return (
    info.algorithm.algorithmId === ecOid &&
    info.algorithm.algorithmParams instanceof asn1js.ObjectIdentifier &&
    info.algorithm.algorithmParams.valueBlock.toString() === curveOid
  );
}
function commonNameIs(cert: Certificate, name: string): boolean {
  return (
    cert.subject.typesAndValues.length === 1 &&
    cert.subject.typesAndValues[0]?.type === "2.5.4.3" &&
    cert.subject.typesAndValues[0]?.value instanceof asn1js.Utf8String &&
    cert.subject.typesAndValues[0].value.valueBlock.value === name
  );
}
function signedWithP256Sha256(cert: Certificate): boolean {
  return (
    cert.signatureAlgorithm.algorithmId === sigOid &&
    cert.signatureAlgorithm.algorithmParams === undefined &&
    cert.signature.algorithmId === sigOid &&
    cert.signature.algorithmParams === undefined
  );
}
export async function createIssuer(): Promise<IssuerState> {
  const keys = await crypto.subtle.generateKey(ec, true, ["sign", "verify"]);
  const privateKeyPem = pem("PRIVATE KEY", await crypto.subtle.exportKey("pkcs8", keys.privateKey));
  const cert = new Certificate();
  cert.version = 2;
  cert.serialNumber = serial();
  cert.issuer = named("Agent Gateway Enrollment CA");
  cert.subject = named("Agent Gateway Enrollment CA");
  cert.notBefore = new Time({ value: new Date(Date.now() - 60000) });
  cert.notAfter = new Time({ value: new Date(Date.now() + 10 * 365 * 86400000) });
  await cert.subjectPublicKeyInfo.importKey(keys.publicKey);
  cert.extensions = [
    extension(
      "2.5.29.19",
      true,
      new BasicConstraints({ cA: true, pathLenConstraint: 0 }).toSchema(),
    ),
    extension(
      "2.5.29.15",
      true,
      new asn1js.BitString({ valueHex: new Uint8Array([0x04]), unusedBits: 2 }),
    ),
  ];
  await cert.sign(keys.privateKey, "SHA-256");
  const issuerCertificatePem = pem("CERTIFICATE", cert.toSchema(true).toBER());
  const state = { privateKeyPem, issuerCertificatePem };
  await validateIssuer(state);
  return state;
}
export async function validateIssuer(state: IssuerState): Promise<void> {
  const cert = certificate(state.issuerCertificatePem);
  const bc = find(cert, "2.5.29.19");
  const ku = find(cert, "2.5.29.15");
  if (
    cert.version !== 2 ||
    !signedWithP256Sha256(cert) ||
    !hasEcP256(cert.subjectPublicKeyInfo) ||
    !bc?.critical ||
    !ku?.critical ||
    cert.issuer.typesAndValues.length !== 1 ||
    !commonNameIs(cert, "Agent Gateway Enrollment CA") ||
    cert.issuer.typesAndValues[0]?.type !== "2.5.4.3" ||
    !(cert.issuer.typesAndValues[0]?.value instanceof asn1js.Utf8String) ||
    !Buffer.from(cert.issuer.toSchema().toBER()).equals(
      Buffer.from(cert.subject.toSchema().toBER()),
    ) ||
    cert.notBefore.value.getTime() > Date.now() ||
    cert.notAfter.value.getTime() <= Date.now() ||
    cert.extensions?.length !== 2
  )
    throw new Error("Invalid issuer");
  const constraints = new BasicConstraints({ schema: extensionSchema(bc) });
  const usage = extensionSchema(ku);
  if (
    !constraints.cA ||
    constraints.pathLenConstraint !== 0 ||
    !(usage instanceof asn1js.BitString) ||
    usage.valueBlock.unusedBits !== 2 ||
    !Buffer.from(usage.valueBlock.valueHexView).equals(Buffer.from([0x04])) ||
    !(await cert.verify())
  )
    throw new Error("Invalid issuer");
  const privateKey = await crypto.subtle.importKey(
    "pkcs8",
    Uint8Array.from(decodePem("PRIVATE KEY", state.privateKeyPem)),
    ec,
    false,
    ["sign"],
  );
  const challenge = randomBytes(32);
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    privateKey,
    challenge,
  );
  if (
    !(await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      await cert.getPublicKey(),
      signature,
      challenge,
    ))
  )
    throw new Error("Invalid issuer");
}
export async function prepareEnrollment(input: {
  issuer: IssuerState;
  csrPem: string;
  token: string;
  now: number;
}): Promise<PreparedEnrollment> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(input.token)) throw new Error("Invalid enrollment request");
  const token = Buffer.from(input.token, "base64url");
  if (token.length !== 32 || token.toString("base64url") !== input.token)
    throw new Error("Invalid enrollment request");
  const bytes = decodePem("CERTIFICATE REQUEST", input.csrPem);
  const csr = new CertificationRequest({ schema: schema(bytes) });
  if (
    !Buffer.from(csr.toSchema(false).toBER()).equals(Buffer.from(bytes)) ||
    csr.version !== 0 ||
    csr.subject.typesAndValues.length !== 0 ||
    (csr.attributes?.length ?? 0) !== 0 ||
    csr.signatureAlgorithm.algorithmId !== sigOid ||
    csr.signatureAlgorithm.algorithmParams !== undefined ||
    !hasEcP256(csr.subjectPublicKeyInfo) ||
    !(await csr.verify())
  )
    throw new Error("Invalid enrollment request");
  const issuer = certificate(input.issuer.issuerCertificatePem);
  if (issuer.notAfter.value.getTime() < input.now + 86400000)
    throw new Error("Issuer lifetime insufficient");
  const key = await crypto.subtle.importKey(
    "pkcs8",
    Uint8Array.from(decodePem("PRIVATE KEY", input.issuer.privateKeyPem)),
    ec,
    false,
    ["sign"],
  );
  const agentId = randomUUID();
  if (!uuid.test(agentId)) throw new Error("Invalid identity");
  const cert = new Certificate();
  cert.version = 2;
  cert.serialNumber = serial();
  cert.issuer = issuer.subject;
  cert.subject = named(agentId);
  cert.notBefore = new Time({ value: new Date(input.now - 60000) });
  cert.notAfter = new Time({ value: new Date(input.now + 86400000) });
  cert.subjectPublicKeyInfo = csr.subjectPublicKeyInfo;
  cert.extensions = [
    extension("2.5.29.19", true, new BasicConstraints({ cA: false }).toSchema()),
    extension(
      "2.5.29.15",
      true,
      new asn1js.BitString({ valueHex: new Uint8Array([0x80]), unusedBits: 7 }),
    ),
    extension(
      "2.5.29.37",
      false,
      new ExtKeyUsage({ keyPurposes: ["1.3.6.1.5.5.7.3.2"] }).toSchema(),
    ),
    extension(
      "2.5.29.17",
      false,
      new AltName({
        altNames: [new GeneralName({ type: 6, value: `urn:agent-gateway:agent:${agentId}` })],
      }).toSchema(),
    ),
  ];
  await cert.sign(key, "SHA-256");
  const certificatePem = pem("CERTIFICATE", cert.toSchema(true).toBER());
  const output = certificate(certificatePem);
  const bc = find(output, "2.5.29.19");
  const ku = find(output, "2.5.29.15");
  const eku = find(output, "2.5.29.37");
  const san = find(output, "2.5.29.17");
  const usage = ku ? extensionSchema(ku) : null;
  const altNames = san ? new AltName({ schema: extensionSchema(san) }).altNames : [];
  if (
    output.version !== 2 ||
    !signedWithP256Sha256(output) ||
    !hasEcP256(output.subjectPublicKeyInfo) ||
    !bc?.critical ||
    !ku?.critical ||
    !eku ||
    !san ||
    output.extensions?.length !== 4 ||
    new BasicConstraints({ schema: extensionSchema(bc) }).cA ||
    !(usage instanceof asn1js.BitString) ||
    usage.valueBlock.unusedBits !== 7 ||
    !Buffer.from(usage.valueBlock.valueHexView).equals(Buffer.from([0x80])) ||
    new ExtKeyUsage({ schema: extensionSchema(eku) }).keyPurposes.join() !== "1.3.6.1.5.5.7.3.2" ||
    altNames.length !== 1 ||
    altNames[0]?.type !== 6 ||
    altNames[0]?.value !== `urn:agent-gateway:agent:${agentId}` ||
    !commonNameIs(output, agentId) ||
    !Buffer.from(output.issuer.toSchema().toBER()).equals(
      Buffer.from(issuer.subject.toSchema().toBER()),
    ) ||
    output.notBefore.value.getTime() > input.now ||
    output.notAfter.value.getTime() <= input.now ||
    output.notAfter.value.getTime() > issuer.notAfter.value.getTime() ||
    !Buffer.from(output.subjectPublicKeyInfo.toSchema().toBER()).equals(
      Buffer.from(csr.subjectPublicKeyInfo.toSchema().toBER()),
    ) ||
    !(await output.verify(issuer))
  )
    throw new Error("Invalid issued certificate");
  return {
    tokenDigest: digest(token),
    agentId,
    spkiSha256: digest(csr.subjectPublicKeyInfo.toSchema().toBER()),
    certificatePem,
    issuerCertificatePem: input.issuer.issuerCertificatePem,
    expiresAt: output.notAfter.value.getTime(),
  };
}

/** Validate a stored ledger 05 identity without loading the issuer private key. */
export async function validateAgentCredential(input: {
  certificatePem: string;
  issuerCertificatePem: string;
  agentId: string;
  spkiSha256: string;
  fingerprint: string;
  now: number;
}): Promise<KeyObject> {
  const { certificatePem, issuerCertificatePem, agentId, spkiSha256, fingerprint, now } = input;
  if (
    certificatePem.length > 8192 ||
    issuerCertificatePem.length > 8192 ||
    !uuid.test(agentId) ||
    !/^[a-f0-9]{64}$/.test(spkiSha256) ||
    !/^[a-f0-9]{64}$/.test(fingerprint) ||
    !Number.isSafeInteger(now)
  )
    throw new Error("Invalid agent credential");
  const issuer = certificate(issuerCertificatePem);
  const leaf = certificate(certificatePem);
  const issuerBc = find(issuer, "2.5.29.19");
  const issuerKu = find(issuer, "2.5.29.15");
  const issuerUsage = issuerKu ? extensionSchema(issuerKu) : null;
  const bc = find(leaf, "2.5.29.19");
  const ku = find(leaf, "2.5.29.15");
  const eku = find(leaf, "2.5.29.37");
  const san = find(leaf, "2.5.29.17");
  const usage = ku ? extensionSchema(ku) : null;
  const names = san ? new AltName({ schema: extensionSchema(san) }).altNames : [];
  if (
    issuer.version !== 2 ||
    !signedWithP256Sha256(issuer) ||
    !hasEcP256(issuer.subjectPublicKeyInfo) ||
    !commonNameIs(issuer, "Agent Gateway Enrollment CA") ||
    !Buffer.from(issuer.issuer.toSchema().toBER()).equals(
      Buffer.from(issuer.subject.toSchema().toBER()),
    ) ||
    issuer.extensions?.length !== 2 ||
    !issuerBc?.critical ||
    !issuerKu?.critical ||
    !new BasicConstraints({ schema: extensionSchema(issuerBc) }).cA ||
    new BasicConstraints({ schema: extensionSchema(issuerBc) }).pathLenConstraint !== 0 ||
    !(issuerUsage instanceof asn1js.BitString) ||
    issuerUsage.valueBlock.unusedBits !== 2 ||
    !Buffer.from(issuerUsage.valueBlock.valueHexView).equals(Buffer.from([0x04])) ||
    issuer.notBefore.value.getTime() > now ||
    issuer.notAfter.value.getTime() <= now ||
    !(await issuer.verify()) ||
    leaf.version !== 2 ||
    !signedWithP256Sha256(leaf) ||
    !hasEcP256(leaf.subjectPublicKeyInfo) ||
    leaf.extensions?.length !== 4 ||
    !bc?.critical ||
    !ku?.critical ||
    !eku ||
    !san ||
    new BasicConstraints({ schema: extensionSchema(bc) }).cA ||
    !(usage instanceof asn1js.BitString) ||
    usage.valueBlock.unusedBits !== 7 ||
    !Buffer.from(usage.valueBlock.valueHexView).equals(Buffer.from([0x80])) ||
    new ExtKeyUsage({ schema: extensionSchema(eku) }).keyPurposes.join() !== "1.3.6.1.5.5.7.3.2" ||
    names.length !== 1 ||
    names[0]?.type !== 6 ||
    names[0]?.value !== `urn:agent-gateway:agent:${agentId}` ||
    !commonNameIs(leaf, agentId) ||
    !Buffer.from(leaf.issuer.toSchema().toBER()).equals(
      Buffer.from(issuer.subject.toSchema().toBER()),
    ) ||
    leaf.notBefore.value.getTime() > now ||
    leaf.notAfter.value.getTime() <= now ||
    leaf.notAfter.value.getTime() > issuer.notAfter.value.getTime() ||
    digest(decodePem("CERTIFICATE", certificatePem)) !== fingerprint ||
    digest(leaf.subjectPublicKeyInfo.toSchema().toBER()) !== spkiSha256 ||
    !(await leaf.verify(issuer))
  )
    throw new Error("Invalid agent credential");
  return new X509Certificate(certificatePem).publicKey;
}
