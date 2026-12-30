import { AgentError, agentId, type AgentCall, type Check } from "@agent-gateway/protocol";
import { Diagnostic } from "../connection";
import type { Host } from "../local";
import { localCall } from "./socket";
import { configureAgent } from "./wizard";

export const agentsHelp = "agent-gateway-daemon agents configure | list | check [id] | remove <id>";
type Print = (message: string) => void;

function success(id: string, check: Check) {
  return [id, "ACP v1 compatible", check.name, check.version, ...check.capabilities]
    .filter(Boolean)
    .join(" ");
}

export async function commands(call: AgentCall, args: string[], print: Print) {
  const [action, id] = args;
  if (args.length > 2 || (id !== undefined && !agentId.safeParse(id).success))
    throw new Diagnostic(agentsHelp);
  if (action === "list" && !id) {
    const { agents } = await call("agents.list", {});
    if (!agents.length) print("No agents configured.");
    for (const a of agents)
      print(
        [
          a.agentId,
          "configured",
          a.command,
          a.source?.registryId,
          a.source?.version,
          a.source?.distribution,
          a.lastCheck?.status,
          a.lastCheck?.status === "failed" && a.lastCheck.code,
        ]
          .filter(Boolean)
          .join(" "),
      );
    return;
  }
  if (action === "remove" && id) {
    const { revision } = await call("agents.list", {});
    await call("agents.remove", { agentId: id, revision });
    print("Removed profile " + id + ". Installed software retained.");
    return;
  }
  if (action !== "check") throw new Diagnostic(agentsHelp);
  const ids = id ? [id] : (await call("agents.list", {})).agents.map((a) => a.agentId);
  if (!ids.length) throw new Diagnostic("No agents configured. Run agents configure.");
  let failed = false;
  for (const agentId of ids) {
    try {
      print(success(agentId, (await call("agents.check", { agentId })).check));
    } catch (error) {
      if (!(error instanceof AgentError) || error.code === "cancelled") throw error;
      failed = true;
      print(agentId + " " + error.code + " " + error.message);
    }
  }
  if (failed) throw new Diagnostic("One or more checks failed.");
}

export async function agentsCLI(host: Host, args: string[], signal: AbortSignal) {
  if (args[0] === "--help" || !args.length) return console.log(agentsHelp);
  const interactive = args[0] === "configure" && args.length === 1;
  if (interactive && (!process.stdin.isTTY || !process.stdout.isTTY))
    throw new Diagnostic("agents configure requires a terminal.");
  let previous = "";
  const call = localCall(host, signal, (mode) => {
    if (!interactive && mode !== previous)
      console.log("Execution context: " + host.name + " • " + host.home + " • " + mode);
    previous = mode;
  });
  if (!interactive) return commands(call, args, console.log);
  await configureAgent(call, () => [host.name, host.home, previous].join("  ·  "), signal);
}
