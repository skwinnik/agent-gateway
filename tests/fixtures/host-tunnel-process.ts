import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { tmpdir } from "node:os";

export function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
export async function until(
  check: () => boolean,
  label: string,
  milliseconds = 6000,
): Promise<void> {
  const deadline = performance.now() + milliseconds;
  while (!check()) {
    if (performance.now() >= deadline) throw new Error(`Deadline: ${label}`);
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
  }
}
export async function within<T>(work: Promise<T>, milliseconds: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Deadline: ${label}`)), milliseconds);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
export type FixtureProcess = {
  child: ChildProcess;
  messages: unknown[];
  output(): string;
  done: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
  stop(signal?: NodeJS.Signals): Promise<void>;
};
export function launchHostFixture(
  entry: string,
  args: string[] = [],
  environment: Record<string, string> = {},
  imports: string[] = [],
): FixtureProcess {
  const child = spawn(
    process.execPath,
    [...imports.flatMap((file) => ["--import", file]), entry, ...args],
    {
      cwd: tmpdir(),
      env: { PATH: "/usr/bin:/bin", ...environment },
      stdio: ["ignore", "pipe", "pipe", "ipc"],
    },
  );
  const messages: unknown[] = [];
  let output = "";
  child.on("message", (value: unknown) => {
    // Private measurement replies are consumed by their checkpoint listener only.
    if (record(value) && "queueMeasurement" in value) return;
    if (messages.length >= 4096) child.kill("SIGKILL");
    else messages.push(value);
  });
  const collect = (bytes: Buffer): void => {
    output += bytes.toString("utf8");
    if (output.length > 32768) child.kill("SIGKILL");
  };
  child.stdout?.on("data", collect);
  child.stderr?.on("data", collect);
  const deadline = setTimeout(() => child.kill("SIGKILL"), 55000);
  const done = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
    (resolve, reject) => {
      child.once("error", reject);
      child.once("close", (code, signal) => {
        clearTimeout(deadline);
        resolve({ code, signal });
      });
    },
  );
  void done.catch(() => {});
  return {
    child,
    messages,
    output: () => output,
    done,
    async stop(signal = "SIGTERM") {
      if (child.exitCode === null && child.signalCode === null) child.kill(signal);
      try {
        await within(done, 5000, "fixture shutdown");
      } finally {
        if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
        await within(done, 2000, "fixture forced cleanup");
      }
    },
  };
}

// Preserve primary assertions as well as every cleanup failure in private evidence.
export async function settleHostFixtures(
  failures: unknown[],
  cleanup: readonly (() => Promise<void>)[],
): Promise<void> {
  for (const close of cleanup) {
    try {
      await close();
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length)
    throw new AggregateError(
      failures,
      failures.map((error) => (error instanceof Error ? error.message : String(error))).join("\n"),
    );
}
