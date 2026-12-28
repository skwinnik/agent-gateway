import { expect, test } from "vite-plus/test";
import * as asn1js from "asn1js";
import {
  AltName,
  Attribute,
  AttributeTypeAndValue,
  BasicConstraints,
  Certificate,
  CertificationRequest,
  ExtKeyUsage,
  Extension,
  RelativeDistinguishedNames,
  Time,
} from "pkijs";
import { createIssuer, prepareEnrollment, validateIssuer } from "./enrollment-crypto.ts";

async function requestPem(
  curve: "P-256" | "P-384" = "P-256",
  extension = false,
  hash = "SHA-256",
): Promise<string> {
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: curve }, true, [
    "sign",
    "verify",
  ]);
  const request = new CertificationRequest();
  if (extension)
    request.attributes = [new Attribute({ type: "1.2.840.113549.1.9.14", values: [] })];
  await request.subjectPublicKeyInfo.importKey(keys.publicKey);
  await request.sign(keys.privateKey, hash);
  const bytes = Buffer.from(request.toSchema(true).toBER());
  return `-----BEGIN CERTIFICATE REQUEST-----\n${bytes
    .toString("base64")
    .match(/.{1,64}/g)
    ?.join("\n")}\n-----END CERTIFICATE REQUEST-----\n`;
}
function parsedCertificate(value: string): Certificate {
  const der = Buffer.from(value.split("\n").slice(1, -2).join(""), "base64");
  return new Certificate({ schema: asn1js.fromBER(der).result });
}
function extensionValue(value: Extension): asn1js.AsnType {
  return asn1js.fromBER(value.extnValue.valueBlock.valueHexView).result;
}
async function changedIssuer(
  original: Awaited<ReturnType<typeof createIssuer>>,
  change: (certificate: Certificate) => void,
): Promise<Awaited<ReturnType<typeof createIssuer>>> {
  const certificate = parsedCertificate(original.issuerCertificatePem);
  change(certificate);
  const privateDer = Buffer.from(
    original.privateKeyPem.split("\n").slice(1, -2).join(""),
    "base64",
  );
  const key = await crypto.subtle.importKey(
    "pkcs8",
    privateDer,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  await certificate.sign(key, "SHA-256");
  const der = Buffer.from(certificate.toSchema(true).toBER());
  return {
    ...original,
    issuerCertificatePem: `-----BEGIN CERTIFICATE-----\n${der
      .toString("base64")
      .match(/.{1,64}/g)
      ?.join("\n")}\n-----END CERTIFICATE-----\n`,
  };
}

test("dedicated issuer validates after reopen and signs a proven independent CSR", async () => {
  const issuer = await createIssuer();
  await validateIssuer(issuer);
  const csrPem = await requestPem();
  const result = await prepareEnrollment({
    issuer,
    csrPem,
    token: Buffer.alloc(32, 7).toString("base64url"),
    now: Date.now(),
  });
  expect(result.agentId).toMatch(
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,
  );
  expect(result.certificatePem).toContain("BEGIN CERTIFICATE");
  expect(result.issuerCertificatePem).toBe(issuer.issuerCertificatePem);
  expect(result.spkiSha256).toMatch(/^[a-f0-9]{64}$/);
  const leaf = parsedCertificate(result.certificatePem);
  const authority = parsedCertificate(result.issuerCertificatePem);
  const csr = new CertificationRequest({
    schema: asn1js.fromBER(Buffer.from(csrPem.split("\n").slice(1, -2).join(""), "base64")).result,
  });
  expect(leaf.signatureAlgorithm.algorithmParams).toBeUndefined();
  expect(authority.signatureAlgorithm.algorithmParams).toBeUndefined();
  expect(leaf.subject.typesAndValues[0]?.type).toBe("2.5.4.3");
  expect(leaf.subject.typesAndValues[0]?.value).toBeInstanceOf(asn1js.Utf8String);
  expect(authority.subject.typesAndValues[0]?.type).toBe("2.5.4.3");
  expect(authority.subject.typesAndValues[0]?.value).toBeInstanceOf(asn1js.Utf8String);
  expect(Buffer.from(leaf.subjectPublicKeyInfo.toSchema().toBER())).toEqual(
    Buffer.from(csr.subjectPublicKeyInfo.toSchema().toBER()),
  );
  expect(leaf.notAfter.value.getTime()).toBe(result.expiresAt);
  expect(leaf.extensions?.map((item) => item.extnID).sort()).toEqual([
    "2.5.29.15",
    "2.5.29.17",
    "2.5.29.19",
    "2.5.29.37",
  ]);
  const eku = leaf.extensions?.find((item) => item.extnID === "2.5.29.37");
  const san = leaf.extensions?.find((item) => item.extnID === "2.5.29.17");
  expect(eku && new ExtKeyUsage({ schema: extensionValue(eku) }).keyPurposes).toEqual([
    "1.3.6.1.5.5.7.3.2",
  ]);
  expect(
    san &&
      new AltName({ schema: extensionValue(san) }).altNames.map((name) => [name.type, name.value]),
  ).toEqual([[6, `urn:agent-gateway:agent:${result.agentId}`]]);
  expect(await leaf.verify(authority)).toBe(true);
  await expect(
    prepareEnrollment({
      issuer,
      csrPem: csrPem + csrPem,
      token: Buffer.alloc(32, 7).toString("base64url"),
      now: Date.now(),
    }),
  ).rejects.toThrow();
  await expect(
    prepareEnrollment({ issuer, csrPem, token: "invalid", now: Date.now() }),
  ).rejects.toThrow();
  await expect(
    prepareEnrollment({
      issuer,
      csrPem: await requestPem("P-384"),
      token: Buffer.alloc(32, 7).toString("base64url"),
      now: Date.now(),
    }),
  ).rejects.toThrow();
  await expect(
    prepareEnrollment({
      issuer,
      csrPem: await requestPem("P-256", true),
      token: Buffer.alloc(32, 7).toString("base64url"),
      now: Date.now(),
    }),
  ).rejects.toThrow();
  await expect(
    prepareEnrollment({
      issuer,
      csrPem: await requestPem("P-256", false, "SHA-384"),
      token: Buffer.alloc(32, 7).toString("base64url"),
      now: Date.now(),
    }),
  ).rejects.toThrow();
  const der = Buffer.from(csrPem.split("\n").slice(1, -2).join(""), "base64");
  der[der.length - 1] ^= 1;
  const invalidProof = `-----BEGIN CERTIFICATE REQUEST-----\n${der
    .toString("base64")
    .match(/.{1,64}/g)
    ?.join("\n")}\n-----END CERTIFICATE REQUEST-----\n`;
  await expect(
    prepareEnrollment({
      issuer,
      csrPem: invalidProof,
      token: Buffer.alloc(32, 7).toString("base64url"),
      now: Date.now(),
    }),
  ).rejects.toThrow();
  await expect(
    validateIssuer({ ...issuer, privateKeyPem: (await createIssuer()).privateKeyPem }),
  ).rejects.toThrow();
  await expect(
    validateIssuer(
      await changedIssuer(issuer, (certificate) => {
        certificate.notAfter = new Time({ value: new Date(Date.now() - 1000) });
      }),
    ),
  ).rejects.toThrow();
  const nonUtf8Issuer = await changedIssuer(issuer, (certificate) => {
    const name = new RelativeDistinguishedNames({
      typesAndValues: [
        new AttributeTypeAndValue({
          type: "2.5.4.3",
          value: new asn1js.PrintableString({ value: "Agent Gateway Enrollment CA" }),
        }),
      ],
    });
    certificate.subject = name;
    certificate.issuer = name;
  });
  expect(
    parsedCertificate(nonUtf8Issuer.issuerCertificatePem).subject.typesAndValues[0]?.value,
  ).toBeInstanceOf(asn1js.PrintableString);
  await expect(validateIssuer(nonUtf8Issuer)).rejects.toThrow();
  await expect(
    validateIssuer(
      await changedIssuer(issuer, (certificate) => {
        certificate.extensions = certificate.extensions?.map((item) =>
          item.extnID === "2.5.29.19"
            ? new Extension({
                extnID: item.extnID,
                critical: true,
                extnValue: new BasicConstraints({ cA: false }).toSchema().toBER(),
              })
            : item,
        );
      }),
    ),
  ).rejects.toThrow();
});
