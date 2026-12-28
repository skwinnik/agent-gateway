import { createHash, X509Certificate } from "node:crypto";
import {
  closeSync,
  constants,
  existsSync,
  openSync,
  readFileSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { join } from "node:path";
import { openStore } from "./index.ts";

const [stateDir, gate, consumeGate, id, tokenDigest, nowText] = process.argv.slice(2);
const now = Number(nowText);
if (!stateDir || !gate || !consumeGate || !id || !tokenDigest || !Number.isSafeInteger(now))
  process.exit(2);
writeSync(1, "ready");
const deadline = Date.now() + 3000;
while (!existsSync(gate) && Date.now() < deadline)
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
if (!existsSync(gate)) process.exit(2);
function openWithRetry(): ReturnType<typeof openStore> {
  const openDeadline = Date.now() + 5000;
  while (Date.now() < openDeadline) {
    try {
      return openStore({ role: "gateway", stateDir });
    } catch (error) {
      if (
        !(error instanceof Error) ||
        ![
          "Storage busy: quiescence required",
          "Storage changed during inspection",
          "Storage identity changed",
          "Storage file identity changed",
          "Storage metadata identity changed",
          "database is locked",
          "database is busy",
        ].includes(error.message)
      )
        throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    }
  }
  throw new Error("Race child timed out opening storage");
}
function withRaceLock<T>(run: () => T): T {
  const lock = join(stateDir, "race-worker.lock");
  const lockDeadline = Date.now() + 5000;
  while (Date.now() < lockDeadline) {
    let fd: number;
    try {
      fd = openSync(lock, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600);
    } catch (error) {
      if (!(error instanceof Error) || !("code" in error) || error.code !== "EEXIST") throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
      continue;
    }
    closeSync(fd);
    try {
      return run();
    } finally {
      unlinkSync(lock);
    }
  }
  throw new Error("Race child timed out waiting for storage");
}
const eligible = withRaceLock(() => {
  const preflight = openWithRetry();
  try {
    return preflight.transaction((tx) => tx.canEnroll(tokenDigest, now));
  } finally {
    preflight.close();
  }
});
if (!eligible) process.exit(3);
writeSync(1, "checked");
const consumeDeadline = Date.now() + 3000;
while (!existsSync(consumeGate) && Date.now() < consumeDeadline)
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
if (!existsSync(consumeGate)) process.exit(2);
const certificatePem = readFileSync(join(stateDir, `${id}.crt`), "utf8");
const issuerCertificatePem = readFileSync(join(stateDir, "issuer.crt"), "utf8");
const spkiSha256 = createHash("sha256")
  .update(new X509Certificate(certificatePem).publicKey.export({ type: "spki", format: "der" }))
  .digest("hex");
const result = withRaceLock(() => {
  const store = openWithRetry();
  try {
    return store.transaction((tx) =>
      tx.consumeLink(
        {
          tokenDigest,
          agentId: id,
          spkiSha256,
          certificatePem,
          issuerCertificatePem,
          expiresAt: now + 60000,
        },
        now,
      ),
    );
  } finally {
    store.close();
  }
});
process.exit(result === "registered" ? 0 : result === "denied" ? 20 : 3);
