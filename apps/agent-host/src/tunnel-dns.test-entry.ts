// A real resolver child that deliberately never answers. The production
// isolated resolver must kill and drain it on timeout or local shutdown.
if (!process.channel || process.env.AGENT_GATEWAY_LOOKUP_CHILD !== "1")
  throw new Error("Fixture IPC required");
process.channel.ref();
const deadline = setTimeout(() => process.exit(1), 10_000);
process.on("disconnect", () => {
  clearTimeout(deadline);
  process.exitCode = 0;
});
process.on("message", () => {});
