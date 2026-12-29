import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
const mode = process.argv[2];
if (mode === "success") process.stdout.write("control passed\n");
else if (mode === "failure") process.exitCode = 7;
else if (mode === "flood") process.stdout.write("x".repeat(2 * 1024 * 1024));
else if (mode === "descendant") {
  process.on("SIGTERM", () => {});
  setTimeout(() => writeFileSync(process.argv[3], "leaked process"), 1000);
} else {
  process.on("SIGTERM", () => {});
  if (mode === "orphan")
    spawn(process.execPath, [import.meta.filename, "descendant", process.argv[3]], {
      stdio: "ignore",
    });
  setInterval(() => {}, 1000);
}
