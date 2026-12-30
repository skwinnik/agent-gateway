import {
  AgentError,
  checkFailure,
  hostDeadline,
  encodeReply,
  failureReply,
  parseAgentRequest,
  type AgentRequest,
  type AgentResult,
  type Definition,
  type Selection,
} from "@agent-gateway/protocol";
import type { Host } from "../local";
import { check } from "./check";
import { discover, resolveCommand, searchPath } from "./discovery";
import { install } from "./install";
import { catalog, selectRegistry } from "./registry";
import { commit, listAgents, readAgents, recordCheck, reviewed } from "./store";

async function prepare(
  host: Host,
  dirs: string[],
  selection: Selection,
  signal: AbortSignal,
): Promise<{ definition: Definition; cleanup?: () => void }> {
  if (selection.kind === "custom") {
    const { command, args, env } = selection;
    return { definition: resolveCommand({ command, args, env }, dirs) };
  }
  if (selection.kind === "detected") {
    const found = discover(dirs).candidates.find(
      (c) => c.id === selection.id && c.fingerprint === selection.fingerprint,
    );
    if (!found) throw new AgentError("selection_changed");
    return { definition: { command: found.command, args: found.args } };
  }
  const { launch, asset } = await selectRegistry(dirs, signal, selection);
  if (launch) return { definition: launch };
  if (!asset) throw new AgentError("unsupported_distribution");
  const { command, cleanup } = await install(host, asset, signal);
  const { registryId, version, distribution } = selection;
  return {
    definition: {
      command,
      args: asset.args,
      env: asset.env,
      source: { registryId, version, distribution },
    },
    cleanup,
  };
}

export async function operate(
  host: Host,
  request: AgentRequest,
  parent: AbortSignal,
): Promise<AgentResult> {
  const signal = AbortSignal.any([parent, AbortSignal.timeout(hostDeadline)]);
  try {
    signal.throwIfAborted();
    if (request.method === "agents.remove") return commit(host, request.params);
    const { revision, agents } = readAgents(host);
    const dirs = searchPath(host);
    switch (request.method) {
      case "agents.list":
        return { revision, agents: listAgents(host, agents) };
      case "agents.discover":
        return discover(dirs);
      case "agents.registry":
        return { choices: (await catalog(dirs, signal)).map((o) => o.choice) };
      case "agents.check": {
        const { agentId } = request.params;
        if (!Object.hasOwn(agents, agentId)) throw new AgentError("agent_not_found");
        let result;
        try {
          result = await check(host, resolveCommand(agents[agentId], dirs), signal);
          signal.throwIfAborted();
        } catch (error) {
          const code = checkFailure.safeParse(
            signal.aborted ? "timeout" : error instanceof AgentError ? error.code : undefined,
          );
          if (!parent.aborted && code.success)
            recordCheck(host, { agentId, revision }, { status: "failed", code: code.data });
          throw error;
        }
        recordCheck(host, { agentId, revision }, { status: "passed" });
        return { agentId, revision, check: result };
      }
      case "agents.add":
      case "agents.replace": {
        const create = request.method === "agents.add";
        reviewed({ revision, agents }, request.params, create);
        const { definition, cleanup } = await prepare(host, dirs, request.params.selection, signal);
        try {
          const result = await check(host, definition, signal);
          signal.throwIfAborted();
          return { ...commit(host, request.params, definition, create), check: result };
        } catch (error) {
          cleanup?.();
          throw error;
        }
      }
    }
  } catch (error) {
    if (signal.aborted) throw new AgentError(parent.aborted ? "cancelled" : "timeout");
    if (error instanceof AgentError) throw error;
    throw new AgentError("launch_failed");
  }
}

export async function dispatch(host: Host, text: string, signal: AbortSignal, busy = false) {
  let id = "";
  try {
    const request = parseAgentRequest(text);
    id = request.id;
    if (busy) throw new AgentError("busy");
    const result = await operate(host, request, signal);
    return encodeReply(request, result);
  } catch (error) {
    if (!id) {
      try {
        id = JSON.parse(text)?.id;
      } catch {
        return;
      }
      if (typeof id !== "string" || id.length > 64) return;
    }
    return failureReply(id, error);
  }
}
