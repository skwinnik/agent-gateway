import { openStore } from "./index.ts";
import { createHash, X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [stateDir, stage, id, tokenDigest, nowText] = process.argv.slice(2);
if (
  !stateDir ||
  !["before", "after", "ack", "migrate-before", "migrate-after", "migrate-ack"].includes(
    stage ?? "",
  )
)
  process.exit(2);
const store = openStore({ role: "gateway", stateDir });
if (stage.startsWith("migrate-")) {
  const issuer = {
    privateKeyPem: readFileSync(join(stateDir, "issuer.key"), "utf8"),
    issuerCertificatePem: readFileSync(join(stateDir, "issuer.crt"), "utf8"),
  };
  if (stage === "migrate-before") {
    store.transaction((tx) => {
      tx.initializeRegistry(issuer);
      process.kill(process.pid, "SIGKILL");
    });
  } else {
    store.transaction((tx) => tx.initializeRegistry(issuer));
    if (stage === "migrate-ack") process.stdout.write("ack");
    process.kill(process.pid, "SIGKILL");
  }
} else {
  const now = Number(nowText);
  if (!id || !tokenDigest || !Number.isSafeInteger(now)) process.exit(2);
  const certificatePem = readFileSync(join(stateDir, "leaf.crt"), "utf8");
  const issuerCertificatePem = readFileSync(join(stateDir, "issuer.crt"), "utf8");
  const spkiSha256 = createHash("sha256")
    .update(new X509Certificate(certificatePem).publicKey.export({ type: "spki", format: "der" }))
    .digest("hex");
  const input = {
    tokenDigest,
    agentId: id,
    spkiSha256,
    certificatePem,
    issuerCertificatePem,
    expiresAt: now + 60000,
  };
  if (stage === "before") {
    store.transaction((tx) => {
      tx.consumeLink(input, now);
      process.kill(process.pid, "SIGKILL");
    });
  } else {
    if (store.transaction((tx) => tx.consumeLink(input, now)) !== "registered") process.exit(3);
    if (stage === "ack") {
      process.stdout.write("ack", () => {
        setInterval(() => {}, 1000);
      });
    } else process.kill(process.pid, "SIGKILL");
  }
}
