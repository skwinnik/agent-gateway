import { diagnostic } from "@agent-gateway/gateway-probes/check";

// Drain pending child close events and diagnostic output before exiting.
process.exitCode = await diagnostic("agent-host", process.argv.slice(2));
