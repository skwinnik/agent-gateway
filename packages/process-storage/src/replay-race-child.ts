import { openStore } from "./index.ts";

const [stateDir, agentId, fingerprint, nonce, nowText, expiresText] = process.argv.slice(2);
if (!stateDir || !agentId || !fingerprint || !nonce) process.exit(2);
const now = Number(nowText);
const expiresAt = Number(expiresText);
if (!Number.isSafeInteger(now) || !Number.isSafeInteger(expiresAt)) process.exit(2);
try {
  const store = openStore({ role: "gateway", stateDir });
  const accepted = store.transaction((tx) =>
    tx.admitAgentNonce({ agentId, fingerprint, nonce, now, expiresAt }),
  );
  store.close();
  process.stdout.write(accepted ? "1" : "0");
} catch {
  process.stdout.write("busy");
}
