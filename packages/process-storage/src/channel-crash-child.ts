import { openStore } from "./index.ts";

const [stateDir, phase] = process.argv.slice(2);
if (!stateDir || (phase !== "before" && phase !== "after"))
  throw new Error("Invalid channel crash fixture");
const store = openStore({ role: "gateway", stateDir });
if (phase === "before") {
  store.transaction((tx) => {
    tx.rotateChannelCredential({ id: "alpha", verifier: "b".repeat(64) });
    process.kill(process.pid, "SIGKILL");
  });
} else {
  store.transaction((tx) => tx.rotateChannelCredential({ id: "alpha", verifier: "c".repeat(64) }));
  process.kill(process.pid, "SIGKILL");
}
