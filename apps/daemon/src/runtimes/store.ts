import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readFileSync } from "node:fs";
import { z } from "zod";
import {
  runtimeId,
  piId,
  type InstructionModes,
  RuntimeError,
  type Definition,
  launchDefinition,
  lastCheck,
  type LastCheck,
  revision,
} from "@agent-gateway/protocol";
import { assertPrivate, lock, writePrivate, privatePath, type Host } from "../local";
import { piCheckKey, workspaceRoot } from "./builtin";

const file = z.strictObject({ runtimes: z.record(runtimeId, launchDefinition) });
export function fingerprint(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

// JSON.parse validates syntax but silently keeps the last occurrence of a key.
// Walk just the strings and object boundaries, comparing decoded key names.
export function uniqueJson(text: string): unknown {
  const value = JSON.parse(text);
  const keys: Set<string>[] = [];
  for (const [token] of text.matchAll(/"(?:[^"\\]|\\.)*"\s*:?|[{}]/g)) {
    if (token === "{") keys.push(new Set());
    else if (token === "}") keys.pop();
    else if (token.endsWith(":")) {
      const name = JSON.parse(token.slice(0, -1));
      const object = keys.at(-1)!;
      if (object.has(name)) throw Error();
      object.add(name);
    }
  }
  return value;
}

const limit = 1024 * 1024;
export function readPrivateText(host: Host, path: string, maxBytes: number) {
  if (!privatePath(host, host.dir, true) || !privatePath(host, path)) return;
  // Validate the opened file too, in case an editor replaced the path.
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd);
    assertPrivate(host, info);
    if (info.size > maxBytes) throw Error();
    return new TextDecoder("utf8", { fatal: true, ignoreBOM: true }).decode(readFileSync(fd));
  } finally {
    closeSync(fd);
  }
}

export function readRuntimes(host: Host) {
  try {
    const data = readPrivateText(host, host.runtimes, limit);
    if (data === undefined)
      return { revision: fingerprint("absent"), runtimes: file.parse({ runtimes: {} }).runtimes };
    return { ...file.parse(uniqueJson(data)), revision: fingerprint(data) };
  } catch {
    throw new RuntimeError("invalid_config");
  }
}

const checksFile = z.record(revision, lastCheck);
function readChecks(host: Host): Record<string, LastCheck> {
  try {
    const data = readPrivateText(host, host.runtimeChecks, 8 * limit);
    return data === undefined ? {} : checksFile.parse(uniqueJson(data));
  } catch {
    // Missing or damaged check state must not prevent managing the runtimes.
    return {};
  }
}

function checkKey(id: string, definition: Definition) {
  return fingerprint(JSON.stringify([id, definition]));
}

type Runtimes = Record<string, Definition>;
export function listRuntimes(host: Host, runtimes: Runtimes) {
  const checks = readChecks(host);
  return Object.entries(runtimes).map(([runtimeId, definition]) => ({
    runtimeId,
    command: definition.command,
    source: definition.source,
    lastCheck: checks[checkKey(runtimeId, definition)],
  }));
}
export function builtInPi(host: Host) {
  return {
    runtimeId: piId,
    builtin: true,
    workspaceRoot: workspaceRoot(host),
    lastCheck: readChecks(host)[piCheckKey()],
  } as const;
}

// Called while holding runtimes.lock. Drop results for removed or edited definitions.
function saveChecks(host: Host, runtimes: Runtimes, id: string, result?: LastCheck) {
  try {
    privatePath(host, host.runtimeChecks);
    const previous = readChecks(host);
    const next: Record<string, LastCheck> = {};
    const piKey = piCheckKey();
    const piResult = id === piId ? result : previous[piKey];
    if (piResult) next[piKey] = piResult;
    for (const [key, definition] of Object.entries(runtimes)) {
      const hash = checkKey(key, definition);
      const value = key === id ? result : previous[hash];
      if (value) next[hash] = value;
    }
    writePrivate(host.runtimeChecks, JSON.stringify(next) + "\n");
  } catch {
    // A cache write failure cannot roll back a committed runtime or its installed binary.
  }
}
export type Mutation = { runtimeId: string; revision: string };
export function reviewed(
  current: ReturnType<typeof readRuntimes>,
  { runtimeId, revision }: Mutation,
  create: boolean,
) {
  if (runtimeId === piId) throw new RuntimeError("runtime_read_only");
  if (current.revision !== revision) throw new RuntimeError("stale_revision");
  if (Object.hasOwn(current.runtimes, runtimeId) === create)
    throw new RuntimeError(create ? "duplicate_id" : "runtime_not_found");
  return current.runtimes;
}

export function recordCheck(host: Host, change: Mutation, result: LastCheck) {
  let release;
  try {
    release = lock(host, "runtimes");
  } catch {
    throw new RuntimeError("busy");
  }
  try {
    const current = readRuntimes(host);
    if (current.revision !== change.revision) throw new RuntimeError("stale_revision");
    const runtimes =
      change.runtimeId === piId ? current.runtimes : reviewed(current, change, false);
    saveChecks(host, runtimes, change.runtimeId, result);
  } finally {
    release();
  }
}

export function commit(
  host: Host,
  change: Mutation,
  definition?: Definition,
  create = false,
  instructionModes?: InstructionModes,
) {
  let release;
  try {
    release = lock(host, "runtimes");
    const runtimes = reviewed(readRuntimes(host), change, create);
    if (definition) runtimes[change.runtimeId] = definition;
    else delete runtimes[change.runtimeId];
    const stored = file.parse({ runtimes });
    const data = JSON.stringify(stored, null, 2) + "\n";
    if (Buffer.byteLength(data) > limit) throw new RuntimeError("too_large");
    writePrivate(host.runtimes, data);
    saveChecks(
      host,
      stored.runtimes,
      change.runtimeId,
      definition ? { status: "passed", instructionModes } : undefined,
    );
    return { runtimeId: change.runtimeId, revision: fingerprint(data) };
  } catch (error) {
    if (error instanceof RuntimeError) throw error;
    throw new RuntimeError("write_failed");
  } finally {
    release?.();
  }
}
