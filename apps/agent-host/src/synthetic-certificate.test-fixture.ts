import { createPrivateKey, createPublicKey } from "node:crypto";
import * as asn1js from "asn1js";
import {
  AttributeTypeAndValue,
  BasicConstraints,
  Certificate,
  CertificationRequest,
  Extension,
  ExtKeyUsage,
  GeneralName,
  GeneralNames,
} from "pkijs";
import { createHostKeyAndCsr, pemDecode, pemEncode } from "./host-identity.ts";

export async function certificateFixture(
  csrPem?: string,
  options: { sanId?: string; eku?: string; issuerCa?: boolean } = {},
): Promise<{
  response: { agentId: string; certificatePem: string; issuerCertificatePem: string };
  privateKeyPem: string;
}> {
  const agentId = crypto.randomUUID();
  const host = await createHostKeyAndCsr();
  const issuerKeys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ]);
  const hostSpki = createPublicKey(createPrivateKey(host.privateKeyPem)).export({
    type: "spki",
    format: "der",
  });
  const hostPublicKey = await crypto.subtle.importKey(
    "spki",
    hostSpki,
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["verify"],
  );
  const suppliedCsr = csrPem
    ? new CertificationRequest({
        schema: asn1js.fromBER(pemDecode("CERTIFICATE REQUEST", csrPem, 6_000)).result,
      })
    : null;
  if (suppliedCsr && !(await suppliedCsr.verify())) throw new Error("Synthetic CSR unavailable");
  const issuer = new Certificate();
  issuer.version = 2;
  issuer.serialNumber = new asn1js.Integer({ value: 1 });
  issuer.subject.typesAndValues.push(
    new AttributeTypeAndValue({
      type: "2.5.4.3",
      value: new asn1js.Utf8String({ value: "Agent Gateway Enrollment CA" }),
    }),
  );
  issuer.issuer = issuer.subject;
  issuer.notBefore.value = new Date(Date.now() - 60_000);
  issuer.notAfter.value = new Date(Date.now() + 86_400_000);
  await issuer.subjectPublicKeyInfo.importKey(issuerKeys.publicKey);
  issuer.extensions = [
    new Extension({
      extnID: "2.5.29.19",
      critical: true,
      extnValue: new BasicConstraints({ cA: options.issuerCa ?? true, pathLenConstraint: 0 })
        .toSchema()
        .toBER(false),
    }),
    new Extension({
      extnID: "2.5.29.15",
      critical: true,
      extnValue: new asn1js.BitString({ valueHex: new Uint8Array([0x04]).buffer }).toBER(false),
    }),
  ];
  await issuer.sign(issuerKeys.privateKey, "SHA-256");
  const leaf = new Certificate();
  leaf.version = 2;
  leaf.serialNumber = new asn1js.Integer({ value: 2 });
  leaf.subject.typesAndValues.push(
    new AttributeTypeAndValue({
      type: "2.5.4.3",
      value: new asn1js.Utf8String({ value: agentId }),
    }),
  );
  leaf.issuer = issuer.subject;
  leaf.notBefore.value = new Date(Date.now() - 60_000);
  leaf.notAfter.value = new Date(Date.now() + 3_600_000);
  if (suppliedCsr) leaf.subjectPublicKeyInfo = suppliedCsr.subjectPublicKeyInfo;
  else await leaf.subjectPublicKeyInfo.importKey(hostPublicKey);
  leaf.extensions = [
    new Extension({
      extnID: "2.5.29.19",
      critical: true,
      extnValue: new BasicConstraints({ cA: false }).toSchema().toBER(false),
    }),
    new Extension({
      extnID: "2.5.29.15",
      critical: true,
      extnValue: new asn1js.BitString({ valueHex: new Uint8Array([0x80]).buffer }).toBER(false),
    }),
    new Extension({
      extnID: "2.5.29.37",
      critical: false,
      extnValue: new ExtKeyUsage({ keyPurposes: [options.eku ?? "1.3.6.1.5.5.7.3.2"] })
        .toSchema()
        .toBER(false),
    }),
    new Extension({
      extnID: "2.5.29.17",
      critical: false,
      extnValue: new GeneralNames({
        names: [
          new GeneralName({
            type: 6,
            value: `urn:agent-gateway:agent:${options.sanId ?? agentId}`,
          }),
        ],
      })
        .toSchema()
        .toBER(false),
    }),
  ];
  await leaf.sign(issuerKeys.privateKey, "SHA-256");
  return {
    privateKeyPem: host.privateKeyPem,
    response: {
      agentId,
      certificatePem: pemEncode("CERTIFICATE", leaf.toSchema(true).toBER(false)),
      issuerCertificatePem: pemEncode("CERTIFICATE", issuer.toSchema(true).toBER(false)),
    },
  };
}
