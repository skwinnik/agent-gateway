import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readFileSync } from "node:fs";
import { z } from "zod";
import { agentId, AgentError, type Definition, launchDefinition } from "@agent-gateway/protocol";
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
export function readAgents(host: Host) {
  try {
    if (!privatePath(host, host.dir, true) || !privatePath(host, host.agents))
      return { revision: fingerprint("absent"), agents: file.parse({ agents: {} }).agents };
    // Validate the opened file too, in case an editor replaced the path.
    const fd = openSync(
      host.agents,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const info = fstatSync(fd);
      assertPrivate(host, info);
      if (info.size > limit) throw Error();
      const data = new TextDecoder("utf8", { fatal: true, ignoreBOM: true }).decode(
        readFileSync(fd),
      );
      return { ...file.parse(uniqueJson(data)), revision: fingerprint(data) };
    } finally {
      closeSync(fd);
    }
  } catch {
    throw new AgentError("invalid_config");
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

export function commit(host: Host, change: Mutation, definition?: Definition, create = false) {
  let release;
  try {
    release = lock(host, "agents");
    const agents = reviewed(readAgents(host), change, create);
    if (definition) agents[change.agentId] = definition;
    else delete agents[change.agentId];
    const data = JSON.stringify(file.parse({ agents }), null, 2) + "\n";
    if (Buffer.byteLength(data) > limit) throw new AgentError("too_large");
    writePrivate(host.agents, data);
    return { agentId: change.agentId, revision: fingerprint(data) };
  } catch (error) {
    if (error instanceof AgentError) throw error;
    throw new AgentError("write_failed");
  } finally {
    release?.();
  }
}
