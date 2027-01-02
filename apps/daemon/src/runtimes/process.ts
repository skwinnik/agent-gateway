import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { accessSync, constants, statSync, mkdirSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { RuntimeError, piId, type PiSettings, type ExecutionError } from "@agent-gateway/protocol";
import { piArgs, piLaunch, type Launch } from "./builtin";
import { privatePath, type Host } from "../local";
import { searchPath } from "./discovery";
import { readRuntimes } from "./store";

export class LiveError extends Error {
  constructor(readonly code: ExecutionError) {
    super(code);
  }
}

export function resolveRuntime(host: Host, runtimeId: string, workspace: string) {
  const { runtimes } = readRuntimes(host);
  if (runtimeId !== piId && !Object.hasOwn(runtimes, runtimeId))
    throw new RuntimeError("runtime_not_found");
  if (workspace !== "scratch") {
    try {
      if (!isAbsolute(workspace) || !statSync(workspace).isDirectory()) throw Error();
      accessSync(workspace, constants.R_OK | constants.X_OK);
    } catch {
      throw new LiveError("workspace_unavailable");
    }
  }
  return runtimeId === piId ? piLaunch : runtimes[runtimeId];
}

import type { Channel } from "../sessions/descriptor";
export type Bootstrap = {
  channel?: Channel;
  conversationId: string;
  settings: PiSettings;
  diagnostics?: { processId: string; generation: string | null };
};
function sessionDirectory(host: Host, conversationId: string) {
  const sessions = join(host.dir, "pi-sessions");
  try {
    if (!privatePath(host, host.dir, true) || !z.uuidv4().safeParse(conversationId).success)
      throw Error();
    const directory = join(sessions, conversationId);
    for (const dir of [sessions, directory]) {
      if (!privatePath(host, dir, true)) mkdirSync(dir, { mode: 0o700 });
      if (!privatePath(host, dir, true)) throw Error();
    }
    return directory;
  } catch {
    throw new LiveError("workspace_unavailable");
  }
}

export function launch(host: Host, definition: Launch, cwd: string, bootstrap?: Bootstrap) {
  if (bootstrap && definition !== piLaunch) throw new LiveError("invalid_config");
  const directory = bootstrap && sessionDirectory(host, bootstrap.conversationId);
  try {
    const builtin = "builtin" in definition;
    const child = spawn(
      builtin ? process.execPath : definition.command,
      builtin ? piArgs() : (definition.args ?? []),
      {
        cwd,
        detached: true,
        shell: false,
        stdio: bootstrap?.diagnostics
          ? ["pipe", "pipe", "pipe", "pipe", "pipe"]
          : bootstrap
            ? ["pipe", "pipe", "pipe", "pipe"]
            : "pipe",
        env: builtin
          ? { HOME: host.dir }
          : {
              ...process.env,
              HOME: host.home,
              PATH: searchPath(host).join(":"),
              ...definition.env,
            },
      },
    );
    if (bootstrap) {
      const pipe = child.stdio[3];
      if (!child.pid || !pipe || !("end" in pipe)) {
        child.kill();
        throw new LiveError("launch_failed");
      }
      pipe.once("error", () => child.kill());
      child.stdio[4]?.on("error", () => child.stdio[4]?.destroy());
      pipe.end(
        JSON.stringify({
          workspace: cwd,
          directory,
          settings: bootstrap.settings,
          channel: bootstrap.channel,
          diagnostics: bootstrap.diagnostics,
        }),
      );
    }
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
