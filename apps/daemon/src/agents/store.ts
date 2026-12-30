import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readFileSync } from "node:fs";
import { z } from "zod";
import {
  agentId,
  AgentError,
  type Definition,
  launchDefinition,
  lastCheck,
  type LastCheck,
  revision,
} from "@agent-gateway/protocol";
import { assertPrivate, lock, writePrivate, privatePath, type Host } from "../local";

const file = z.strictObject({ agents: z.record(agentId, launchDefinition) });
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
function readPrivateText(host: Host, path: string, maxBytes: number) {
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

export function readAgents(host: Host) {
  try {
    const data = readPrivateText(host, host.agents, limit);
    if (data === undefined)
      return { revision: fingerprint("absent"), agents: file.parse({ agents: {} }).agents };
    return { ...file.parse(uniqueJson(data)), revision: fingerprint(data) };
  } catch {
    throw new AgentError("invalid_config");
  }
}

const checksFile = z.record(revision, lastCheck);
function readChecks(host: Host): Record<string, LastCheck> {
  try {
    const data = readPrivateText(host, host.agentChecks, 8 * limit);
    return data === undefined ? {} : checksFile.parse(uniqueJson(data));
  } catch {
    // Missing or damaged check state must not prevent managing the profiles.
    return {};
  }
}

function checkKey(id: string, definition: Definition) {
  return fingerprint(JSON.stringify([id, definition]));
}

type Profiles = Record<string, Definition>;
export function listAgents(host: Host, agents: Profiles) {
  const checks = readChecks(host);
  return Object.entries(agents).map(([agentId, definition]) => ({
    agentId,
    command: definition.command,
    source: definition.source,
    lastCheck: checks[checkKey(agentId, definition)],
  }));
}

// Called under the profile lock. Drop results for removed or edited definitions.
function saveChecks(host: Host, agents: Profiles, id: string, result?: LastCheck) {
  try {
    privatePath(host, host.agentChecks);
    const previous = readChecks(host);
    const next: Record<string, LastCheck> = {};
    for (const [key, definition] of Object.entries(agents)) {
      const hash = checkKey(key, definition);
      const value = key === id ? result : previous[hash];
      if (value) next[hash] = value;
    }
    writePrivate(host.agentChecks, JSON.stringify(next) + "\n");
  } catch {
    // A cache write failure cannot roll back a committed profile or its installed binary.
  }
}
export type Mutation = { agentId: string; revision: string };
export function reviewed(
  current: ReturnType<typeof readAgents>,
  { agentId, revision }: Mutation,
  create: boolean,
) {
  if (current.revision !== revision) throw new AgentError("stale_revision");
  if (Object.hasOwn(current.agents, agentId) === create)
    throw new AgentError(create ? "duplicate_id" : "agent_not_found");
  return current.agents;
}

export function recordCheck(host: Host, change: Mutation, result: LastCheck) {
  let release;
  try {
    release = lock(host, "agents");
  } catch {
    throw new AgentError("busy");
  }
  try {
    const agents = reviewed(readAgents(host), change, false);
    saveChecks(host, agents, change.agentId, result);
  } finally {
    release();
  }
}

export function commit(host: Host, change: Mutation, definition?: Definition, create = false) {
  let release;
  try {
    release = lock(host, "agents");
    const agents = reviewed(readAgents(host), change, create);
    if (definition) agents[change.agentId] = definition;
    else delete agents[change.agentId];
    const stored = file.parse({ agents });
    const data = JSON.stringify(stored, null, 2) + "\n";
    if (Buffer.byteLength(data) > limit) throw new AgentError("too_large");
    writePrivate(host.agents, data);
    saveChecks(host, stored.agents, change.agentId, definition ? { status: "passed" } : undefined);
    return { agentId: change.agentId, revision: fingerprint(data) };
  } catch (error) {
    if (error instanceof AgentError) throw error;
    throw new AgentError("write_failed");
  } finally {
    release?.();
  }
}
