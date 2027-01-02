import { randomUUID } from "node:crypto";
import {
  accessSync,
  constants,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
  type Stats,
} from "node:fs";
import { userInfo } from "node:os";
import { dirname, join, isAbsolute } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { enrollment, setupToken } from "@agent-gateway/protocol";
import { Diagnostic, options, type Connection } from "./connection";
import type { Config } from "./daemon-loop";

export type Account = { uid: number; homedir: string; username: string };
export function account(
  user: Account = userInfo(),
  platform: string = process.platform,
  paths?: { dir: string; socket: string; runtimeSocket: string },
) {
  if (platform !== "darwin" && platform !== "linux")
    throw new Diagnostic("Requires macOS or Linux.");
  if (
    !Number.isSafeInteger(user.uid) ||
    user.uid <= 0 ||
    !isAbsolute(user.homedir) ||
    user.homedir === "/" ||
    !/^[a-zA-Z_][a-zA-Z0-9._-]*$/.test(user.username) ||
    /\p{Cc}/u.test(user.homedir)
  )
    throw new Diagnostic("Use a non-root OS account with a home directory.");
  const dir = paths?.dir ?? join(user.homedir, ".agent-gateway");
  return {
    uid: user.uid,
    home: user.homedir,
    name: user.username,
    development: !!paths,
    dir,
    platform,
    config: join(dir, "config.json"),
    runtimes: join(dir, "runtimes.json"),
    runtimeChecks: join(dir, "runtime-checks.json"),
    runtimeSocket: paths?.runtimeSocket ?? join(dir, "runtimes.sock"),
    log: join(dir, "daemon.log"),
    socket: paths?.socket ?? join(dir, "status.sock"),
    entry: join(dir, "bin", "daemon.mjs"),
    releases: join(dir, "bin", "releases"),
    launchAgents: join(user.homedir, "Library", "LaunchAgents"),
  };
}
export type Host = ReturnType<typeof account>;

export function writePrivate(path: string, contents: string) {
  const temp = join(dirname(path), "." + randomUUID());
  try {
    writeFileSync(temp, contents, { flag: "wx", mode: 0o600, flush: true });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}

export function privatePath(host: Host, path: string, directory = false) {
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info) return false;
  assertPrivate(host, info, directory);
  return true;
}

export function assertPrivate(host: Host, info: Stats, directory = false) {
  if (
    info.uid !== host.uid ||
    info.mode & 0o077 ||
    (directory ? !info.isDirectory() : !info.isFile() || info.nlink !== 1)
  )
    throw new Diagnostic("Expected owner-only daemon storage. Check file permissions.");
}

export function storage(host: Host) {
  if (!privatePath(host, host.dir, true)) mkdirSync(host.dir, { mode: 0o700 });
  const limit = host.platform === "darwin" ? 104 : 108;
  if ([host.socket, host.runtimeSocket].some((path) => Buffer.byteLength(path) >= limit))
    throw new Diagnostic("Storage path too long for local daemon sockets.");
  privatePath(host, host.log);
  checkWritable(host.dir);
}

function checkWritable(dir: string) {
  const probe = join(dir, randomUUID());
  try {
    writeFileSync(probe, "", { flag: "wx", mode: 0o600 });
    accessSync(dir, constants.W_OK | constants.X_OK);
  } finally {
    rmSync(probe, { force: true });
  }
}

// SQLite releases this exclusive OS lock on process death, even after SIGKILL.
export function lock(host: Host, kind: "command" | "daemon" | "runtimes") {
  // Older daemon versions also use runtime.lock for exclusive process ownership.
  const path = join(host.dir, kind === "daemon" ? "runtime.lock" : kind + ".lock");
  const db = new DatabaseSync(path);
  try {
    db.exec("BEGIN EXCLUSIVE");
    return () => db.close();
  } catch {
    db.close();
    throw new Diagnostic(
      kind === "daemon"
        ? host.development
          ? "A daemon is already running for this worktree profile."
          : "A daemon is already running for this account."
        : "Another daemon command is in progress.",
    );
  }
}

export function readConfig(host: Host): Config | undefined {
  if (!privatePath(host, host.config)) return;
  try {
    const input = JSON.parse(readFileSync(host.config, "utf8"));
    const { url, headers, ...credentials } = input;
    if (!Array.isArray(headers) || !headers.every((h) => typeof h === "string")) throw Error();
    options({ url, headers });
    return { url, headers, ...enrollment.parse(credentials) };
  } catch {
    throw new Diagnostic("Invalid saved configuration. Check config.json.");
  }
}

export type LaunchOptions = { url?: string; token?: string; header?: string[] };
export type Launch = Connection & { saved?: Config; token?: string };
export function preflight(
  host: Host,
  mode: "setup" | "run",
  { url, token, header }: LaunchOptions,
  checkService: () => void,
): Launch {
  const saved = readConfig(host);
  if (
    (!saved && (!url || !token)) ||
    (token !== undefined && (!url || !setupToken.safeParse(token).success))
  )
    throw new Diagnostic("Provide --url and --token from a fresh gateway command.");
  if (url !== undefined && saved && url !== saved.url)
    throw new Diagnostic("Endpoint differs from the saved gateway.");
  const connection = { url: url ?? saved!.url, headers: header ?? saved?.headers ?? [] };
  options(connection);
  if (mode === "setup") {
    const bin = join(host.dir, "bin");
    if (privatePath(host, bin, true)) accessSync(bin, constants.W_OK | constants.X_OK);
    accessSync(process.execPath, constants.X_OK);
    checkService();
    if (host.platform === "darwin") {
      try {
        mkdirSync(host.launchAgents, { recursive: true, mode: 0o700 });
        const info = lstatSync(host.launchAgents);
        if (!info.isDirectory() || info.uid !== host.uid || info.mode & 0o022) throw Error();
        checkWritable(host.launchAgents);
      } catch {
        throw new Diagnostic("Check ownership and write permissions for ~/Library/LaunchAgents.");
      }
    }
  }
  return { ...connection, saved, token };
}
