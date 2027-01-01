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
import { configureRuntime } from "./wizard";

const runtimesHelp = "See runtimes --help.";
type Print = (message: string) => void;

function success(id: string, check: Check) {
  return [
    id,
    "ACP v1 compatible",
    check.name,
    check.version,
    ...check.capabilities,
    "Instructions: " + ((check.instructionModes?.join(", ") ?? "unknown") || "context"),
  ]
    .filter(Boolean)
    .join(" ");
}

export async function commands(call: RuntimeCall, args: string[], print: Print) {
  const [action, id] = args;
  if (args.length > 2 || (id !== undefined && !effectiveRuntimeId.safeParse(id).success))
    throw new Diagnostic(runtimesHelp);
  if (action === "list" && !id) {
    const { runtimes } = await call("runtimes.list", {});
    if (!runtimes.length) print("No runtimes configured.");
    for (const a of runtimes)
      print(
        [
          a.runtimeId,
          ...("builtin" in a
            ? ["built-in Pi", a.workspaceRoot]
            : [
                "configured",
                a.command,
                a.source?.registryId,
                a.source?.version,
                a.source?.distribution,
              ]),
          a.lastCheck?.status,
          a.lastCheck?.status === "failed" && a.lastCheck.code,
        ]
          .filter(Boolean)
          .join(" "),
      );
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
      print(runtimeId + " " + error.code + " " + error.message);
    }
  }
  if (failed) throw new Diagnostic("One or more checks failed.");
}

export async function runtimesCLI(host: Host, args: string[], signal: AbortSignal) {
  const interactive = args[0] === "configure" && args.length === 1;
  if (interactive && (!process.stdin.isTTY || !process.stdout.isTTY))
    throw new Diagnostic("runtimes configure requires a terminal.");
  let previous = "";
  const call = localCall(host, signal, (mode) => {
    if (!interactive && mode !== previous)
      console.log("Execution context: " + host.name + " • " + host.home + " • " + mode);
    previous = mode;
  });
  if (!interactive) return commands(call, args, console.log);
  await configureRuntime(call, () => [host.name, host.home, previous].join("  ·  "), signal);
}
