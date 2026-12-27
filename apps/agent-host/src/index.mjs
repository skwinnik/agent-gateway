import { diagnostic } from "@agent-gateway/gateway-probes/check";
import { storageCommand } from "@agent-gateway/process-storage/command";

const args = process.argv.slice(2);
// Drain pending child close events and command output before exiting.
process.exitCode =
  args[0] === "storage"
    ? await storageCommand("agent-host", args)
    : await diagnostic("agent-host", args);
if (!args.length || (args.length === 1 && args[0] === "--help")) {
  console.log("Storage: storage <init|status> --state-dir <absolute-directory>");
}
