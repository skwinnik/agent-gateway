import { openStore } from "./index.ts";
import { argv, kill, pid } from "node:process";

const [stateDir, phase] = argv.slice(2);
if (!stateDir || !["before", "after", "grants-before", "grants-after"].includes(phase ?? ""))
  throw new Error("Invalid channel crash fixture");
const store = openStore({ role: "gateway", stateDir });
if (phase === "grants-before") {
  store.transaction((tx) => {
    tx.replaceChatGrants({
      channelId: "alpha",
      chatId: "chat",
      agentIds: ["00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002"],
    });
    kill(pid, "SIGKILL");
  });
} else if (phase === "grants-after") {
  store.transaction((tx) =>
    tx.replaceChatGrants({
      channelId: "alpha",
      chatId: "chat",
      agentIds: ["00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002"],
    }),
  );
  kill(pid, "SIGKILL");
} else if (phase === "before") {
  store.transaction((tx) => {
    tx.rotateChannelCredential({ id: "alpha", verifier: "b".repeat(64) });
    kill(pid, "SIGKILL");
  });
} else {
  store.transaction((tx) => tx.rotateChannelCredential({ id: "alpha", verifier: "c".repeat(64) }));
  kill(pid, "SIGKILL");
}
