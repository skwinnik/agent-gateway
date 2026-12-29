import { spawn } from "node:child_process";
import { closeSync, openSync, writeSync } from "node:fs";

export type ObservationCommand = Readonly<{
  command: string;
  args: readonly string[];
  cwd: string;
  environment: Readonly<Record<string, string>>;
  log: string;
  deadlineMs: number;
  signal?: AbortSignal;
}>;
export function observationEnvironment(): Record<string, string> {
  const environment: Record<string, string> = {};
  for (const key of ["PATH", "TMPDIR", "HOME"]) {
    const value = process.env[key];
    if (value) environment[key] = value;
  }
  return environment;
}
export async function runObservationProcess(options: ObservationCommand): Promise<void> {
  if (!Number.isSafeInteger(options.deadlineMs) || options.deadlineMs < 1)
    throw new Error("Hard deadline required");
  options.signal?.throwIfAborted();
  const log = openSync(options.log, "wx", 0o600);
  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn(options.command, [...options.args], {
        cwd: options.cwd,
        env: options.environment,
        detached: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
      let failure: Error | undefined;
      let bytes = 0;
      const kill = (): void => {
        if (child.pid === undefined) return;
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch (error) {
          if (!(error instanceof Error && "code" in error && error.code === "ESRCH"))
            failure ??= new Error("Could not clean process group");
        }
      };
      const fail = (message: string): void => {
        failure ??= new Error(message);
        kill();
      };
      const abort = (): void => fail("Observation command interrupted");
      options.signal?.addEventListener("abort", abort, { once: true });
      const timer = setTimeout(
        () => fail("Observation command deadline exceeded"),
        options.deadlineMs,
      );
      const collect = (chunk: Buffer): void => {
        bytes += chunk.length;
        if (bytes > 1024 * 1024) fail("Observation command output limit");
        else {
          try {
            writeSync(log, chunk);
          } catch {
            fail("Observation log write failed");
          }
        }
      };
      child.stdout.on("data", collect);
      child.stderr.on("data", collect);
      child.once("error", (error) => {
        failure ??= error;
      });
      child.once("close", (code, signal) => {
        clearTimeout(timer);
        options.signal?.removeEventListener("abort", abort);
        kill();
        if (failure) reject(failure);
        else if (code !== 0 || signal !== null)
          reject(new Error("Observation command failed; inspect private log"));
        else resolve();
      });
      if (options.signal?.aborted) abort();
    });
  } finally {
    closeSync(log);
  }
}
