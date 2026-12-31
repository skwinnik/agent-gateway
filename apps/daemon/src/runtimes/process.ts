import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
import { isAbsolute } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { RuntimeError, type Definition, type ExecutionError } from "@agent-gateway/protocol";
import type { Host } from "../local";
import { searchPath } from "./discovery";
import { readRuntimes } from "./store";

export class LiveError extends Error {
  constructor(readonly code: ExecutionError) {
    super(code);
  }
}

export function resolveRuntime(host: Host, runtimeId: string, workspace: string) {
  const { runtimes } = readRuntimes(host);
  if (!Object.hasOwn(runtimes, runtimeId)) throw new RuntimeError("runtime_not_found");
  try {
    if (!isAbsolute(workspace) || !statSync(workspace).isDirectory()) throw Error();
    accessSync(workspace, constants.R_OK | constants.X_OK);
  } catch {
    throw new LiveError("workspace_unavailable");
  }
  return runtimes[runtimeId];
}

export function launch(host: Host, definition: Definition, cwd: string) {
  try {
    const child = spawn(definition.command, definition.args ?? [], {
      cwd,
      detached: true,
      shell: false,
      stdio: "pipe",
      env: { ...process.env, HOME: host.home, PATH: searchPath(host).join(":"), ...definition.env },
    });
    const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));

    let closing: Promise<void> | undefined;
    return { child, close: () => (closing ??= closeGroup(child, exited)) };
  } catch {
    throw new RuntimeError("launch_failed");
  }
}

async function closeGroup(child: ChildProcessWithoutNullStreams, exited: Promise<void>) {
  child.stdin.end();
  const pid = child.pid;
  if (pid) {
    const group = (signal: NodeJS.Signals | 0) => {
      try {
        process.kill(-pid, signal);
        return true;
      } catch {
        return false;
      }
    };
    for (const signal of ["SIGTERM", "SIGKILL"] as const) {
      for (let i = 0; i < 10 && group(0); i++) await delay(15);
      if (!group(signal)) break;
    }
  }
  child.stdin.destroy();
  child.stdout.destroy();
  child.stderr.destroy();
  if (pid) await exited;
}
