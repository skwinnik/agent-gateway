import type { Server } from "node:https";
import type { IncomingMessage } from "node:http";
import { WebSocketServer, WebSocket } from "ws";
import {
  codes,
  maxMessage,
  maxRuntimeMessage,
  runtimeProtocol,
  RuntimeError,
  type RuntimeMethod,
  request,
  subprotocol,
  type Request,
  type Response,
} from "@agent-gateway/protocol";
import type { Registration } from "./daemons";
import { Remote } from "./remote";
import { GatewayError, type Identity, type Store } from "./store";

export function attach(
  server: Server,
  path: string,
  store: Store,
  {
    timeout = 10_000,
    rate = 8,
    heartbeat = 20_000,
    changed,
  }: {
    timeout?: number;
    rate?: number;
    heartbeat?: number;
    changed?: () => void;
  } = {},
) {
  const active = new Map<string, { ws: WebSocket; registration: Registration; remote: Remote }>();
  const authenticated = new Map<WebSocket, Identity>();
  store.onInvalidate = (id, reason) => {
    active.get(id)?.remote.close();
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
        .some((item) => [subprotocol, runtimeProtocol].includes(item.trim())) ?? false,
    handleProtocols: (protocols) =>
      protocols.has(runtimeProtocol) ? runtimeProtocol : subprotocol,
  });
  wss.on("connection", (ws) => {
    const remote = new Remote(ws);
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
      remote.close();
      waiting.delete(ws);
      authenticated.delete(ws);
      clearTimeout(deadline);
      if (identity && active.get(identity.daemonId)?.ws === ws) {
        active.delete(identity.daemonId);
        changed?.();
      }
    });
    ws.on("message", (data, binary) => {
      if (ws.readyState !== WebSocket.OPEN) return;
      if (registered && ws.protocol === runtimeProtocol) {
        if (binary || !Buffer.isBuffer(data)) return ws.terminate();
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
        if (!identity && rpc.method === "daemon.enroll") {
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
          active.set(identity.daemonId, { ws, registration: rpc.params, remote });
          previous?.remote.close();
          previous?.ws.terminate();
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
    registration(id: string) {
      const current = active.get(id);
      return current?.ws.readyState === WebSocket.OPEN ? current.registration : undefined;
    },
    close() {
      clearInterval(timer);
      store.onInvalidate = undefined;
      for (const { remote } of active.values()) remote.close();
      active.clear();
      for (const ws of wss.clients) ws.terminate();
      wss.close();
    },
  };
}
