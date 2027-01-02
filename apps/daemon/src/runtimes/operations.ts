import {
  RuntimeError,
  piId,
  checkFailure,
  hostDeadline,
  encodeReply,
  failureReply,
  parseRuntimeRequest,
  type RuntimeRequest,
  type RuntimeResult,
  type Definition,
  type Selection,
} from "@agent-gateway/protocol";
import type { Host } from "../local";
import { check } from "./check";
import { discover, resolveCommand, searchPath } from "./discovery";
import { install } from "./install";
import { catalog, selectRegistry } from "./registry";
import { builtInPi, commit, listRuntimes, readRuntimes, recordCheck, reviewed } from "./store";
import { piLaunch } from "./builtin";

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
    if (!found) throw new RuntimeError("selection_changed");
    return { definition: { command: found.command, args: found.args } };
  }
  const { launch, asset } = await selectRegistry(dirs, signal, selection);
  if (launch) return { definition: launch };
  if (!asset) throw new RuntimeError("unsupported_distribution");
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
  request: RuntimeRequest,
  parent: AbortSignal,
): Promise<RuntimeResult> {
  const signal = AbortSignal.any([parent, AbortSignal.timeout(hostDeadline)]);
  try {
    signal.throwIfAborted();
    if (request.method === "runtimes.remove") return commit(host, request.params);
    const { revision, runtimes } = readRuntimes(host);
    const dirs = searchPath(host);
    switch (request.method) {
      case "runtimes.list":
        return { revision, runtimes: [builtInPi(host), ...listRuntimes(host, runtimes)] };
      case "runtimes.discover":
        return discover(dirs);
      case "runtimes.registry":
        return { choices: (await catalog(dirs, signal)).map((o) => o.choice) };
      case "runtimes.check": {
        const { runtimeId } = request.params;
        if (runtimeId !== piId && !Object.hasOwn(runtimes, runtimeId))
          throw new RuntimeError("runtime_not_found");
        let result;
        try {
          result = await check(
            host,
            runtimeId === piId ? piLaunch : resolveCommand(runtimes[runtimeId], dirs),
            signal,
          );
          signal.throwIfAborted();
        } catch (error) {
          const code = checkFailure.safeParse(
            signal.aborted ? "timeout" : error instanceof RuntimeError ? error.code : undefined,
          );
          if (!parent.aborted && code.success)
            recordCheck(host, { runtimeId, revision }, { status: "failed", code: code.data });
          throw error;
        }
        recordCheck(
          host,
          { runtimeId, revision },
          { status: "passed", instructionModes: result.instructionModes },
        );
        return { runtimeId, revision, check: result };
      }
      case "runtimes.add":
      case "runtimes.replace": {
        const create = request.method === "runtimes.add";
        reviewed({ revision, runtimes }, request.params, create);
        const { definition, cleanup } = await prepare(host, dirs, request.params.selection, signal);
        try {
          const result = await check(host, definition, signal);
          signal.throwIfAborted();
          return {
            ...commit(host, request.params, definition, create, result.instructionModes),
            check: result,
          };
        } catch (error) {
          cleanup?.();
          throw error;
        }
      }
    }
  } catch (error) {
    if (signal.aborted) throw new RuntimeError(parent.aborted ? "cancelled" : "timeout");
    if (error instanceof RuntimeError) throw error;
    throw new RuntimeError("launch_failed");
  }
}

export async function dispatch(
  host: Host,
  text: string,
  signal: AbortSignal,
  busy = false,
  assistants = false,
) {
  let id = "";
  try {
    const request = parseRuntimeRequest(text, assistants);
    id = request.id;
    if (busy) throw new RuntimeError("busy");
    const result = await operate(host, request, signal);
    return encodeReply(request, result, assistants);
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
