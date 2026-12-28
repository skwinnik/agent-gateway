import { writeFileSync } from "node:fs";
import { join } from "node:path";

const [pidFile, scratch] = process.argv.slice(2);
if (!pidFile || !scratch) throw new Error("Missing controlled copy paths");
process.on("SIGTERM", () => {});
writeFileSync(join(scratch, "partial-copy"), "synthetic partial copy", { mode: 0o600 });
writeFileSync(pidFile, String(process.pid));
setTimeout(() => {
  process.exitCode = 90;
}, 10000);
setInterval(() => {}, 100);
