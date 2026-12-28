import { openStore } from "./index.ts";

const [stateDir, stage, agentId, fingerprint, nonce, nowText, expiresText] = process.argv.slice(2);
if (
  !stateDir ||
  !agentId ||
  !fingerprint ||
  !nonce ||
  !["before", "after", "ack"].includes(stage ?? "")
)
  process.exit(2);
const now = Number(nowText);
const expiresAt = Number(expiresText);
if (!Number.isSafeInteger(now) || !Number.isSafeInteger(expiresAt)) process.exit(2);
const store = openStore({ role: "gateway", stateDir });
const input = { agentId, fingerprint, nonce, now, expiresAt };
if (stage === "before") {
  store.transaction((tx) => {
    tx.admitAgentNonce(input);
    process.kill(process.pid, "SIGKILL");
  });
} else {
  if (!store.transaction((tx) => tx.admitAgentNonce(input))) process.exit(3);
  if (stage === "ack") process.stdout.write("ack", () => process.kill(process.pid, "SIGKILL"));
  else process.kill(process.pid, "SIGKILL");
}
