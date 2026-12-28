import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";

const [entry, expectedRevision] = process.argv.slice(2);
if (!entry || !expectedRevision) throw new Error("Missing native start fixture arguments");

const portCheck = createServer();
await new Promise<void>((resolve, reject) => {
  portCheck.once("error", reject);
  portCheck.listen(8080, "0.0.0.0", resolve);
});
await new Promise<void>((resolve, reject) =>
  portCheck.close((error) => (error ? reject(error) : resolve())),
);

const gateway = spawn(process.execPath, [entry], {
  env: { PATH: process.env.PATH ?? "" },
  stdio: ["ignore", "ignore", "pipe"],
});
let stderr = "";
gateway.stderr.setEncoding("utf8");
gateway.stderr.on("data", (chunk: string) => {
  stderr += chunk;
});
const closed = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) =>
  gateway.once("close", (code, signal) => resolve({ code, signal })),
);
const watchdog = setTimeout(() => gateway.kill("SIGKILL"), 19000);

try {
  const deadline = Date.now() + 15000;
  for (;;) {
    if (gateway.exitCode !== null || gateway.signalCode !== null)
      throw new Error(`Gateway exited early: ${stderr}`);
    let response: Response;
    try {
      response = await fetch("http://127.0.0.1:8080/revision", {
        signal: AbortSignal.timeout(500),
      });
    } catch (error) {
      if (Date.now() >= deadline) throw error;
      await delay(50);
      continue;
    }
    const body = await response.text();
    if (response.status !== 200 || body !== expectedRevision)
      throw new Error(`Native revision response mismatch: status ${response.status}, body ${body}`);
    break;
  }
} finally {
  gateway.kill("SIGTERM");
  const shutdownTimer = setTimeout(() => gateway.kill("SIGKILL"), 3000);
  try {
    await closed;
  } finally {
    clearTimeout(shutdownTimer);
    clearTimeout(watchdog);
  }
}
