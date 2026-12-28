import { storageCommand, validStateDir } from "@agent-gateway/process-storage/command";

export type GatewayDispatch = { kind: "exit"; code: number } | { kind: "serve"; stateDir?: string };

export async function dispatchGateway(args: string[]): Promise<GatewayDispatch> {
  if (args[0] === "storage") return { kind: "exit", code: await storageCommand("gateway", args) };
  if (args.length === 1 && args[0] === "--help") {
    console.log(
      "gateway\nUsage: [--state-dir <absolute-directory>]\n       storage <init|status> --state-dir <absolute-directory>",
    );
    return { kind: "exit", code: 0 };
  }
  if (args.length === 0) return { kind: "serve" };
  if (args.length === 2 && args[0] === "--state-dir" && validStateDir(args[1]))
    return { kind: "serve", stateDir: args[1] };
  console.error("Invalid arguments. Usage: gateway [--state-dir <absolute-directory>]");
  return { kind: "exit", code: 1 };
}
