import type { Server } from "node:https";
import type { IncomingMessage } from "node:http";
import { WebSocketServer, WebSocket } from "ws";
import {
  codes,
  mcpProtocol,
  mcpCommand,
  mcpInbound,
  mcpReply,
  mcpLimits,
  sameOwner,
  type McpRequest,
  type McpResult,
  type Owner,
  sessionFrame,
  sessionReply,
  sessionLimits,
  sameInstance,
  type Instance,
  type SessionReply,
  type SessionCommand,
  maxMessage,
  maxRuntimeMessage,
  registrationProtocols,
  supportsAssistants,
  supportsDebug,
  debugReply,
  debugControl,
  debugLimits,
  type DebugControl,
  type DebugReply,
  assistantsCommand,
  sessionCommand,
  steeringCommand,
  supportsSteering,
  steeringReply,
  supportsSessions,
  supportsRuntimes,
  RuntimeError,
  type RuntimeMethod,
  type ProviderSettings,
  request,
  subprotocol,
  type Request,
  type Response,
} from "@agent-gateway/protocol";
import type { Registration } from "./daemons";
import { Remote } from "./remote";
import { GatewayError, type Identity, type Store } from "./store";

export type SessionPeer = {
  mcp?: boolean;
  identity: Instance;
  debug?: (message: DebugControl) => boolean;
  assistants?: boolean;
  steering?: boolean;
  send: (command: SessionCommand) => boolean;
};
export type SessionListener = {
  mcp?(peer: SessionPeer, request: McpRequest, signal: AbortSignal): Promise<McpResult>;
  debugFrame?: (peer: SessionPeer, message: DebugReply) => void;
  invalidated?: (id: string) => void;
  connected(peer: SessionPeer): void;
  disconnected(peer: SessionPeer): void;
  receive(peer: SessionPeer, message: SessionReply): void;
};
export function negotiate(protocols: Set<string>) {
  return registrationProtocols.find((p) => protocols.has(p)) ?? false;
}

export function attach(
  server: Server,
  path: string,
  store: Store,
  {
    timeout = 10_000,
    rate = 8,
    heartbeat = 20_000,
    changed,
    sessions,
  }: {
    timeout?: number;
    rate?: number;
    heartbeat?: number;
    sessions?: SessionListener;
    changed?: () => void;
  } = {},
) {
  const active = new Map<
    string,
    {
      ws: WebSocket;
      registration: Registration;
      remote: Remote;
      peer?: SessionPeer;
      abortTools: () => void;
    }
  >();
  const authenticated = new Map<WebSocket, Identity>();
  store.onInvalidate = (id, reason) => {
    sessions?.invalidated?.(id);
    const current = active.get(id);
    current?.remote.close();
    current?.abortTools();
    if (current?.peer) sessions?.disconnected(current.peer);
    const wasActive = active.delete(id);
    for (const [ws, identity] of authenticated) {
      if (identity.daemonId === id) ws.terminate();
    }
    // Deletion publishes its own snapshot even when no socket was registered.
    if (wasActive && reason !== "deleted") changed?.();
  };
  const waiting = new Set<WebSocket>();
  const timer = setInterval(() => {
    for (const { ws } of active.values()) {
      if (waiting.has(ws)) ws.terminate();
      else if (ws.readyState === WebSocket.OPEN) {
        waiting.add(ws);
        ws.ping();
      }
    }
  }, heartbeat);
  const wss = new WebSocketServer({
    server,
    path,
    maxPayload: maxRuntimeMessage,
    perMessageDeflate: false,
    verifyClient: ({ req }: { req: IncomingMessage }) =>
      req.headers["sec-websocket-protocol"]
        ?.split(",")
        .some((item) => registrationProtocols.includes(item.trim())) ?? false,
    handleProtocols: negotiate,
  });
  wss.on("connection", (ws) => {
    const remote = new Remote(ws);
    const tools = new Map<string, { owner: Owner; controller: AbortController }>();
    function abortTools() {
      for (const call of tools.values()) call.controller.abort();
      tools.clear();
    }
    function handleTool(peer: SessionPeer, raw: string) {
      const request = sessionFrame(mcpInbound, raw);
      const { owner } = request.params;
      if (!sameInstance(peer.identity, owner)) return;
      if (request.method === "mcp.cancel") {
        const call = tools.get(request.params.requestId);
        if (call && sameOwner(call.owner, owner)) call.controller.abort();
        return;
      }
      const { id } = request;
      const reply = (value: McpResult) => {
        if (active.get(owner.daemonId)?.peer !== peer || ws.readyState !== WebSocket.OPEN) return;
        const message = { jsonrpc: "2.0", id, result: { owner, value } };
        const data = JSON.stringify(message);
        if (
          !mcpReply.safeParse(message).success ||
          Buffer.byteLength(data) > sessionLimits.frame ||
          ws.bufferedAmount > sessionLimits.buffer / 2
        )
          return ws.terminate();
        ws.send(data);
      };
      if (tools.has(id)) return;
      if (!sessions?.mcp || tools.size >= mcpLimits.concurrent)
        return reply({ kind: "failure", reason: "busy" });
      const controller = new AbortController();
      tools.set(id, { owner, controller });
      const timeout = setTimeout(() => controller.abort(), sessionLimits.choice + 30000);
      void sessions
        .mcp(peer, request, controller.signal)
        .then(reply, () => reply({ kind: "failure", reason: "unavailable" }))
        .finally(() => {
          clearTimeout(timeout);
          tools.delete(id);
        });
    }
    const deadline = setTimeout(() => ws.terminate(), timeout);
    let identity: Identity | undefined;
    let registered = false;
    let requests = 0;
    let since = Date.now();
    function send(reply: Response) {
      ws.send(JSON.stringify(reply));
    }
    ws.on("error", () => ws.terminate());
    ws.on("pong", () => waiting.delete(ws));
    ws.on("close", () => {
      abortTools();
      remote.close();
      waiting.delete(ws);
      authenticated.delete(ws);
      clearTimeout(deadline);
      if (identity && active.get(identity.daemonId)?.ws === ws) {
        const current = active.get(identity.daemonId);
        active.delete(identity.daemonId);
        if (current?.peer) sessions?.disconnected(current.peer);
        changed?.();
      }
    });
    ws.on("message", (data, binary) => {
      if (ws.readyState !== WebSocket.OPEN) return;
      if (registered && supportsRuntimes(ws.protocol)) {
        if (binary || !Buffer.isBuffer(data)) return ws.terminate();
        const current = identity && active.get(identity.daemonId);
        if (!identity || !current || current.ws !== ws) return;
        if (supportsSessions(ws.protocol)) {
          try {
            const value = JSON.parse(data.toString());
            if (value?.method?.startsWith("mcp.")) {
              if (ws.protocol !== mcpProtocol || !current.peer) return ws.terminate();
              return handleTool(current.peer, data.toString());
            }
            if (supportsDebug(ws.protocol) && value?.method?.startsWith("debug.")) {
              const frame = debugReply.safeParse(value);
              if (
                frame.success &&
                current.peer &&
                sameInstance(current.peer.identity, frame.data.params)
              )
                try {
                  sessions?.debugFrame?.(current.peer, frame.data);
                } catch {
                  // An observer failure must not disconnect the execution peer.
                }
              return;
            }
            if (value?.method || String(value?.id).startsWith("s:")) {
              const message = supportsSteering(ws.protocol)
                ? sessionFrame(steeringReply, data.toString())
                : sessionFrame(sessionReply, data.toString());
              if ("method" in message && message.method === "sessions.instance") {
                const { params } = message;
                if (
                  current.peer ||
                  params.daemonId !== identity.daemonId ||
                  params.generation !== identity.generation
                )
                  return ws.terminate();
                const assistants = supportsAssistants(ws.protocol);
                const steering = supportsSteering(ws.protocol);
                const commands =
                  ws.protocol === mcpProtocol
                    ? mcpCommand
                    : assistants
                      ? assistantsCommand
                      : steering
                        ? steeringCommand
                        : sessionCommand;
                current.peer = {
                  mcp: ws.protocol === mcpProtocol,
                  identity: params,
                  steering,
                  assistants,
                  debug: supportsDebug(ws.protocol)
                    ? (message) => {
                        if (
                          active.get(params.daemonId) !== current ||
                          ws.readyState !== WebSocket.OPEN ||
                          ws.bufferedAmount > debugLimits.buffer ||
                          !sameInstance(params, message.params) ||
                          !debugControl.safeParse(message).success
                        )
                          return false;
                        ws.send(JSON.stringify(message));
                        return true;
                      }
                    : undefined,
                  send(command) {
                    if (active.get(params.daemonId) !== current || ws.readyState !== WebSocket.OPEN)
                      return false;
                    if (!commands.safeParse(command).success) return false;
                    const frame = JSON.stringify(command);
                    if (
                      Buffer.byteLength(frame) > sessionLimits.frame ||
                      ws.bufferedAmount > sessionLimits.buffer
                    )
                      return false;
                    ws.send(frame);
                    return true;
                  },
                };
                sessions?.connected(current.peer);
              } else if (
                current.peer &&
                sameInstance(
                  current.peer.identity,
                  "result" in message ? message.result.owner : message.params.owner,
                )
              ) {
                sessions?.receive(current.peer, message);
              }
              return;
            }
          } catch {
            return ws.terminate();
          }
        }
        return remote.receive(data);
      }
      if (Buffer.isBuffer(data) && data.length > maxMessage) return ws.terminate();
      if (Date.now() - since >= 10_000) {
        requests = 0;
        since = Date.now();
      }
      if (++requests > rate) {
        ws.terminate();
        return;
      }
      let id: Request["id"] | null = null;
      try {
        let rpc: Request;
        try {
          if (binary || !Buffer.isBuffer(data)) throw Error();
          rpc = request.parse(JSON.parse(data.toString()));
        } catch {
          throw new GatewayError("protocol");
        }
        id = rpc.id;
        const envelope = { jsonrpc: "2.0", id } as const;
        if (!identity && rpc.method === "daemon.enroll" && ws.protocol === subprotocol) {
          const result = store.redeem(rpc.params.token, rpc.params.expectedDaemonId);
          send({ ...envelope, result });
          ws.close();
        } else if (!identity && rpc.method === "daemon.auth") {
          identity = store.authenticate(rpc.params);
          authenticated.set(ws, identity);
          send({ ...envelope, result: { daemonId: identity.daemonId } });
        } else if (identity && !registered && rpc.method === "daemon.register") {
          store.register(identity);
          send({ ...envelope, result: { daemonId: identity.daemonId } });
          registered = true;
          clearTimeout(deadline);
          const previous = active.get(identity.daemonId);
          active.set(identity.daemonId, {
            abortTools,
            ws,
            registration: supportsAssistants(ws.protocol)
              ? { ...rpc.params, assistants: true }
              : rpc.params,
            remote,
          });
          previous?.abortTools();
          if (previous?.peer) sessions?.disconnected(previous.peer);
          previous?.remote.close();
          previous?.ws.terminate();
          if (supportsSessions(ws.protocol))
            ws.send(JSON.stringify({ jsonrpc: "2.0", method: "sessions.hello", params: identity }));
          changed?.();
        } else throw new GatewayError("protocol");
      } catch (error) {
        const category = error instanceof GatewayError ? error.category : "temporary";
        send({ jsonrpc: "2.0", id, error: { code: codes[category], message: category } });
      }
    });
  });
  return {
    async call(this: void, id: string, method: RuntimeMethod, params: unknown) {
      const current = active.get(id);
      if (!current || current.ws.readyState !== WebSocket.OPEN)
        throw new RuntimeError("daemon_unavailable");
      return current.remote.call(method, params);
    },
    async listModels(this: void, id: string, resolve: () => ProviderSettings) {
      const current = active.get(id);
      if (!current || current.ws.readyState !== WebSocket.OPEN)
        throw new RuntimeError("daemon_unavailable");
      return current.remote.models(resolve);
    },
    registration(id: string) {
      const current = active.get(id);
      return current?.ws.readyState === WebSocket.OPEN ? current.registration : undefined;
    },
    close() {
      clearInterval(timer);
      store.onInvalidate = undefined;
      for (const { remote, peer, abortTools } of active.values()) {
        abortTools();
        remote.close();
        if (peer) sessions?.disconnected(peer);
      }
      active.clear();
      for (const ws of wss.clients) ws.terminate();
      wss.close();
    },
  };
}
