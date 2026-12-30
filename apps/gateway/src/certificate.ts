import { randomUUID, X509Certificate } from "node:crypto";
import { renameSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { loopbackCertificate } from "@agent-gateway/protocol";

export function shareCertificate(dir: string, url: URL, bound: AddressInfo, pem: Buffer) {
  const name = loopbackCertificate(url);
  if (!name || Number(url.port || 443) !== bound.port) return;
  const host = url.hostname === "[::1]" ? "::1" : url.hostname;
  if (host !== "localhost" && host !== bound.address) return;
  const leaf = new X509Certificate(pem);
  if (!(host === "localhost" ? leaf.checkHost(host) : leaf.checkIP(host))) return;
  const path = join(dir, name);
  const temp = join(dir, randomUUID());
  try {
    // A PEM bundle can also contain a private key. Export only the public leaf.
    writeFileSync(temp, leaf.toString(), { flag: "wx", mode: 0o600 });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
  return {
    name,
    selfSigned: leaf.subject === leaf.issuer && leaf.verify(leaf.publicKey),
    remove: () => rmSync(path, { force: true }),
  };
}
