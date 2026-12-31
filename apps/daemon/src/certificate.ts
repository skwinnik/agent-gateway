import { X509Certificate } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { checkServerIdentity, type ConnectionOptions } from "node:tls";
import { loopbackCertificate } from "@agent-gateway/protocol";

export function localTLS(
  url: string,
  user?: { uid: number; homedir: string },
  source?: { directory: string; fingerprint: string },
): ConnectionOptions | undefined {
  const name = loopbackCertificate(new URL(url));
  if (!name) return;
  const { uid, homedir } = user ?? userInfo();
  const dir = source?.directory ?? join(homedir, ".agent-gateway-server");
  const parent = lstatSync(dir, { throwIfNoEntry: false });
  if (!parent?.isDirectory() || parent.uid !== uid || parent.mode & 0o077) return;
  const path = join(dir, name);
  const file = lstatSync(path, { throwIfNoEntry: false });
  if (!file?.isFile() || file.uid !== uid || file.mode & 0o077 || file.nlink !== 1) return;
  const leaf = new X509Certificate(readFileSync(path));
  if (source && leaf.fingerprint256 !== source.fingerprint) return;
  return {
    ca: leaf.toString(),
    allowPartialTrustChain: true,
    checkServerIdentity(host, peer) {
      if (!leaf.raw.equals(peer.raw)) return Error("Local gateway certificate changed.");
      return checkServerIdentity(host, peer);
    },
  };
}
