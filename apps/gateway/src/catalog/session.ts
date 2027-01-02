import { RuntimeError, type RuntimeResult } from "@agent-gateway/protocol";
import type { client as management } from "../client";
import { DaemonNotFound, ManagementError } from "../client-errors";
import type { Daemon } from "../contract";
import type { DebugPayload } from "../debug-contract";
import type { Snapshot } from "../resources";
import { fixtureId } from "./fixtures";

type Client = typeof management;
type Operation = Exclude<keyof Client, "watch" | "watchConversation" | "watchDebug">;
type Responses = {
  [K in Operation]?: (...args: Parameters<Client[K]>) => Awaited<ReturnType<Client[K]>>;
};
export type Backend = "Connected" | "Connecting" | "Disconnected";
export let client: Client;
export function installSession(session: ReturnType<typeof createSession>) {
  client = session.client;
}
export type Scenario = {
  daemons?: Daemon[];
  runtimes?: RuntimeResult<"runtimes.list">["runtimes"];
  pending?: Operation | "runtimes.check";
  chat?: Snapshot;
  replyChunks?: string[];
  debug?: (DebugPayload | "interrupt")[];
  responses?: Responses;
};

export function createSession(scenario: Scenario, initial: Backend = "Connected") {
  let backend = initial;
  let closed = false;
  const daemons = structuredClone(scenario.daemons ?? []);
  const runtimes = structuredClone(scenario.runtimes ?? []);
  const revision = "a".repeat(64);
  const chat = structuredClone(scenario.chat);
  const chunks = [...(scenario.replyChunks ?? [])];
  const timers = new Set<ReturnType<typeof setInterval>>();
  const streams = new Set<() => void>();
  const pending = new Set<() => void>();
  function subscribe(update: () => void, failed: () => void) {
    let received = false;
    function notify() {
      if (closed) return;
      if (backend === "Connected") {
        received = true;
        update();
      } else if (backend === "Disconnected" || received) {
        // A pending reconnect retains the last snapshot, unlike the initial load.
        failed();
      }
    }
    streams.add(notify);
    notify();
    return () => {
      streams.delete(notify);
    };
  }
  function publish() {
    streams.forEach((notify) => notify());
  }
  let attempts = 0;
  const streamsClient: Pick<Client, "watch" | "watchConversation" | "watchDebug"> = {
    watch(receive, failed) {
      return subscribe(() => receive(structuredClone(daemons)), failed);
    },
    watchDebug(id, receive, failed) {
      let fresh = true;
      const attempt = attempts++;
      return subscribe(() => {
        let sequence = 0;
        const events = fresh && !attempt ? scenario.debug : undefined;
        fresh = false;
        for (const payload of events ?? [{ type: "status", status: "live" } as const]) {
          if (payload === "interrupt") {
            failed();
            sequence = 0;
          } else receive({ ...structuredClone(payload), conversationId: id, sequence: ++sequence });
        }
      }, failed);
    },
    watchConversation(id, receive, failed) {
      if (!chat || id !== chat.conversationId) return subscribe(failed, failed);
      const stop = subscribe(() => receive(structuredClone(chat)), failed);
      const reply = chat.conversation.messages.at(-1);
      if (!chunks.length || reply?.role !== "assistant") return stop;
      const timer = setInterval(() => {
        if (backend !== "Connected") return;
        reply.text += chunks.shift();
        chat.cursor++;
        receive(structuredClone(chat));
        if (!chunks.length) clearInterval(timer);
      }, 450);
      timers.add(timer);
      return () => {
        stop();
        clearInterval(timer);
        timers.delete(timer);
      };
    },
  };
  function detail(id: string) {
    const record = daemons.find((d) => d.daemonId === id);
    if (!record) throw new DaemonNotFound();
    return record;
  }
  function review(id: string, confirmed: boolean) {
    const turn = chat?.turns.find((t) => t.turnId === id);
    if (!chat || turn?.state !== "awaiting_context") throw unsupported("review");
    turn.state = confirmed ? "running" : "cancelled_before_send";
    turn.freshContext = confirmed;
    turn.promptAuthorized = confirmed;
    turn.choiceBy = null;
    if (!confirmed) turn.finishedAt = new Date().toISOString();
    chat.cursor++;
    publish();
    return turn;
  }
  let nextId = 100;
  const responses: Responses = {
    decidePermission(_id, turnId, permissionId, optionId) {
      const turn = chat?.turns.find((t) => t.turnId === turnId);
      const option = turn?.permissions
        .find((p) => p.permissionId === permissionId)
        ?.options.find((o) => o.optionId === optionId);
      if (!chat || !turn || !option) throw unsupported("decision");
      turn.permissions = [];
      turn.state = "stopped";
      turn.stopReason = "end_turn";
      turn.finishedAt = new Date().toISOString();
      const allowed = option.kind.startsWith("allow");
      for (const tool of turn.tools) {
        if (tool.status !== "in_progress" && tool.status !== "pending") continue;
        tool.status = allowed ? "completed" : "failed";
        if (tool.mcp && !allowed) tool.title = "MCP request declined or expired";
      }
      chat.conversation.messages.at(-1)!.text = allowed ? "Action completed." : "Request declined.";
      chat.cursor++;
      publish();
      return turn;
    },
    continueTurn: (_id, turnId) => review(turnId, true),
    cancelTurn: (_id, turnId) => review(turnId, false),
    worktreeGateway: () => true,
    list: () => ({ daemons }),
    detail,
    create({ name }) {
      const daemonId = fixtureId(nextId++);
      daemons.push({ daemonId, name, state: "pending", os: null, version: null });
      publish();
      return {
        daemonId,
        name,
        state: "pending",
        command: "echo 'Storybook preview only'",
        expiresAt: new Date(Date.now() + 900_000).toISOString(),
      };
    },
    delete(id) {
      daemons.splice(daemons.indexOf(detail(id)), 1);
      publish();
    },
    runtimes(id, method, params) {
      detail(id);
      if (method === "runtimes.discover")
        return {
          candidates: [
            { id: "studio", command: "/opt/studio", args: ["--acp"], fingerprint: "a".repeat(64) },
          ],
          hints: [],
        };
      if (method === "runtimes.registry")
        return {
          choices: [
            {
              registryId: "studio",
              name: "Studio",
              version: "1.0.0",
              distribution: "npx",
              reference: "studio@1.0.0",
              fingerprint: "b".repeat(64),
              reason: "Requires npx on this host",
            },
          ],
        };
      if (method === "runtimes.check" && "runtimeId" in params) {
        const runtime = runtimes.find((item) => item.runtimeId === params.runtimeId);
        if (!runtime) throw new RuntimeError("runtime_not_found");
        if (runtime.lastCheck?.status === "failed") throw new RuntimeError(runtime.lastCheck.code);
        const instructionModes =
          runtime.lastCheck?.instructionModes ?? (["append", "replace"] as ["append", "replace"]);
        runtime.lastCheck = { status: "passed", instructionModes };
        return {
          runtimeId: runtime.runtimeId,
          revision,
          check: { protocolVersion: 1, capabilities: [], instructionModes },
        };
      }
      if (method !== "runtimes.list") throw unsupported(method);
      return { revision, runtimes };
    },
    ...scenario.responses,
  };
  function unsupported(method: string) {
    return new ManagementError("unsupported", "No Storybook response for " + method);
  }
  function request(method: Operation, args: unknown[]) {
    const signal = args[0] instanceof AbortSignal ? args[0] : undefined;
    const hold = scenario.pending === (method === "runtimes" ? args[1] : method);
    return new Promise((resolve, reject) => {
      function settle() {
        // Keep pending previews in the set until disconnect, cancellation or teardown.
        if (
          !closed &&
          !signal?.aborted &&
          (backend === "Connecting" || (backend === "Connected" && hold))
        )
          return;
        pending.delete(settle);
        signal?.removeEventListener("abort", settle);
        try {
          if (closed || signal?.aborted) throw new DOMException("Request cancelled", "AbortError");
          if (backend === "Disconnected") throw new Error("Backend disconnected");
          const respond = responses[method];
          if (!respond) throw unsupported(method);
          resolve(structuredClone(Reflect.apply(respond, undefined, args)));
        } catch (error) {
          reject(error);
        }
      }
      pending.add(settle);
      signal?.addEventListener("abort", settle);
      settle();
    });
  }

  // Keep method references stable for useResource, including unsupported operations.
  const calls = new Map<string, (...args: unknown[]) => Promise<unknown>>();
  const client = new Proxy(streamsClient as Client, {
    get(target, key: keyof Client) {
      if (key === "watch" || key === "watchConversation" || key === "watchDebug")
        return target[key];
      if (!calls.has(key)) calls.set(key, (...args) => request(key, args));
      return calls.get(key);
    },
  });
  return {
    client,
    connect(next: Backend) {
      if (closed || backend === next) return;
      backend = next;
      publish();
      pending.forEach((settle) => settle());
    },
    close() {
      closed = true;
      timers.forEach((timer) => clearInterval(timer));
      timers.clear();
      streams.clear();
      pending.forEach((settle) => settle());
    },
  };
}
