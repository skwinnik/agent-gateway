import { diagnostic } from "@agent-gateway/gateway-probes/check";
import { storageCommand } from "@agent-gateway/process-storage/command";
import { runDnsChild } from "@agent-gateway/gateway-probes/dns-child";
import { runCopyChild } from "@agent-gateway/process-storage/copy-child";

if (process.env.AGENT_GATEWAY_COPY_CHILD === "1") {
  runCopyChild();
} else if (process.env.AGENT_GATEWAY_LOOKUP_CHILD === "1") {
  runDnsChild();
} else {
  const args = process.argv.slice(2);
  // Drain pending child close events and command output before exiting.
  process.exitCode =
    args[0] === "storage"
      ? await storageCommand("agent-host", args)
      : args[0] === "connect"
        ? await (await import("./enrollment-command.ts")).connectCommand(args)
        : args[0] === "tunnel"
          ? await (await import("./tunnel-command.ts")).tunnelCommand(args)
          : args[0] === "start"
            ? await (await import("./enrollment-command.ts")).startCommand(args)
            : await diagnostic("agent-host", args);
  if (!args.length || (args.length === 1 && args[0] === "--help")) {
    console.log("Storage: storage <init|status> --state-dir <absolute-directory>");
    console.log("Enrollment: connect --state-dir <absolute-directory>");
    console.log("Persistent connection: tunnel --state-dir <absolute-directory>");
    console.log("Offline identity: start --state-dir <absolute-directory>");
  }
}
