// Test-only preflight child: keep the production timeout and SIGKILL cleanup.
if (process.env.AGENT_GATEWAY_COPY_CHILD !== "1") throw new Error("Copy fixture required");
if (process.argv[2] === "storage-reject") process.exit(1);
process.stdin.resume();
setTimeout(() => process.exit(124), 6500);
