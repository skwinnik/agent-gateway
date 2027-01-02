import {
  RuntimeError,
  effectiveRuntimeId,
  piId,
  type RuntimeCall,
  type Check,
} from "@agent-gateway/protocol";
import { Diagnostic } from "../connection";
import type { Host } from "../local";
import { localCall } from "./socket";
import { configureRuntime, checkRows, contextRows, registryDetails, row } from "./wizard";

const runtimesHelp = "See runtimes --help.";
type Print = (message: string) => void;

function success(id: string, check: Check) {
  return [id + " ACP v1 compatible", checkRows(check, id === piId).trimEnd()].join("\n");
}

export async function commands(call: RuntimeCall, args: string[], print: Print) {
  const [action, id] = args;
  if (args.length > 2 || (id !== undefined && !effectiveRuntimeId.safeParse(id).success))
    throw new Diagnostic(runtimesHelp);
  if (action === "list" && !id) {
    const { runtimes } = await call("runtimes.list", {});
    if (!runtimes.length) print("No runtimes configured.");
    for (const a of runtimes) {
      const details = "builtin" in a ? "" : row("Command", a.command) + registryDetails(a);
      const status = a.lastCheck ? row("Last check", a.lastCheck.status) : "";
      const failure = a.lastCheck?.status === "failed" ? row("Error", a.lastCheck.code) : "";
      print(
        a.runtimeId +
          ("builtin" in a ? " Built-in" : " configured") +
          ("\n" + details + status + failure).trimEnd(),
      );
    }
    return;
  }
  if (action === "remove" && id) {
    if (id === piId) throw new RuntimeError("runtime_read_only");
    const { revision } = await call("runtimes.list", {});
    await call("runtimes.remove", { runtimeId: id, revision });
    print("Removed runtime " + id + ". Installed software retained.");
    return;
  }
  if (action !== "check") throw new Diagnostic(runtimesHelp);
  const ids = id ? [id] : (await call("runtimes.list", {})).runtimes.map((a) => a.runtimeId);
  if (!ids.length) throw new Diagnostic("No runtimes configured. Run runtimes configure.");
  let failed = false;
  for (const runtimeId of ids) {
    try {
      print(success(runtimeId, (await call("runtimes.check", { runtimeId })).check));
    } catch (error) {
      if (!(error instanceof RuntimeError) || error.code === "cancelled") throw error;
      failed = true;
      print(runtimeId + " " + error.code + "\n" + row("Reason", error.message).trimEnd());
    }
  }
  if (failed) throw new Diagnostic("One or more checks failed.");
}

export async function runtimesCLI(host: Host, args: string[], signal: AbortSignal) {
  const interactive = args[0] === "configure" && args.length === 1;
  if (interactive && (!process.stdin.isTTY || !process.stdout.isTTY))
    throw new Diagnostic("runtimes configure requires a terminal.");
  let previous = "";
  const context = () => ({ account: host.name, home: host.home, mode: previous });
  const call = localCall(host, signal, (mode) => {
    if (mode === previous) return;
    previous = mode;
    if (!interactive) console.log(contextRows(context()).trimEnd());
  });
  if (!interactive) return commands(call, args, console.log);
  await configureRuntime(call, context, signal);
}
