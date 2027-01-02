import type { ConnectionOptions } from "node:tls";
import { persist } from "./enroll";
import { setTimeout as delay } from "node:timers/promises";
import {
  sessionLimits,
  supportsSessions,
  supportsAssistants,
  supportsModels,
  mcpProtocol,
  mcpCommand,
  supportsDebug,
  debugControl,
  debugLimits,
  assistantsCommand,
  supportsSteering,
  steeringCommand,
  supportsRuntimes,
  sessionCommand,
  sessionFrame,
  type SessionCommand,
  type SessionReply,
  maxRuntimeCalls,
  maxMessage,
  type Credentials,
} from "@agent-gateway/protocol";
import { Registry } from "./sessions/registry";
import { ToolChannel, type ToolRpc } from "./sessions/tool-channel";
import { dispatchModels } from "./models";
import { dispatch } from "./runtimes/operations";
import type { Host } from "./local";
import type WebSocket from "ws";
import {
  connect,
  exchange,
  Diagnostic,
  diagnostic,
  Rejection,
  type Connection,
} from "./connection";
import { version } from "../package.json";

export type Config = Connection & Credentials;
export type Mode = "run" | "service";
export type State = "connecting" | "online" | "disconnected" | "action-required";
export type Status = { mode: Mode; daemonId: string; state: State; error?: string };

export function backoff(attempt: number) {
  return Math.floor(Math.min(60_000, 1000 * 2 ** attempt) * (0.5 + Math.random() / 2));
}

export async function register(ws: WebSocket, { daemonId, key }: Credentials, ready: () => void) {
  const auth = await exchange(ws, {
    jsonrpc: "2.0",
    id: 1,
    method: "daemon.auth",
    params: { daemonId, key },
  });
  if (auth.daemonId !== daemonId) throw new Rejection("identityMismatch");
  const reply = await exchange(
    ws,
    {
      jsonrpc: "2.0",
      id: 2,
      method: "daemon.register",
      params: { version, os: process.platform === "darwin" ? "darwin" : "linux" },
    },
    (id) => {
      if (id === daemonId) ready();
    },
  );
  if (reply.daemonId !== daemonId) throw new Rejection("identityMismatch");
}

// Install synchronously in the acknowledgment handler. The first request
// can arrive in the same TCP read, before the register promise resumes.
export type SessionHandler = (
  command: SessionCommand,
  send: (message: SessionReply) => void,
  steering?: boolean,
  tools?: ToolRpc,
) => void;
export function listenForRuntimes(
  ws: WebSocket,
  host: Host,
  signal: AbortSignal,
  sessions?: SessionHandler,
  debug?: Registry["observers"]["receive"],
) {
  const disconnected = new AbortController();
  const active = AbortSignal.any([signal, disconnected.signal]);
  const pending = new Set<Promise<void>>();
  const assistants = supportsAssistants(ws.protocol);
  const steering = supportsSteering(ws.protocol);
  const tools = ws.protocol === mcpProtocol ? new ToolChannel(ws, active) : undefined;
  const commands = tools
    ? mcpCommand
    : assistants
      ? assistantsCommand
      : steering
        ? steeringCommand
        : sessionCommand;
  ws.once("close", () => disconnected.abort());
  ws.on("message", (data, binary) => {
    if (active.aborted) return;
    if (binary || !Buffer.isBuffer(data)) {
      ws.terminate();
      return;
    }
    let lookup: unknown;
    if (supportsSessions(ws.protocol)) {
      try {
        const raw = data.toString();
        const frame = JSON.parse(raw);
        if (typeof frame?.id === "string" && frame.id.startsWith("m:")) {
          if (!tools) return ws.terminate();
          return tools.receive(raw);
        }
        if (supportsDebug(ws.protocol) && frame?.method?.startsWith("debug.")) {
          const control = debugControl.safeParse(frame);
          if (control.success)
            debug?.(control.data, (message) => {
              if (
                active.aborted ||
                ws.readyState !== ws.OPEN ||
                ws.bufferedAmount > debugLimits.buffer
              )
                return false;
              try {
                ws.send(JSON.stringify(message));
                return true;
              } catch {
                return false;
              }
            });
          return;
        }
        if (supportsModels(ws.protocol) && frame?.method === "providers.models") lookup = frame;
        if (frame?.method?.startsWith("sessions.")) {
          sessions?.(
            sessionFrame<SessionCommand>(commands, raw),
            (message) => {
              if (active.aborted || ws.readyState !== ws.OPEN) return;
              if (ws.bufferedAmount > sessionLimits.buffer) return ws.terminate();
              ws.send(JSON.stringify(message));
            },
            steering,
            tools?.request,
          );
          return;
        }
      } catch {
        return ws.terminate();
      }
    }
    const busy = pending.size >= maxRuntimeCalls;
    const operation = lookup
      ? dispatchModels(lookup, active, busy)
      : dispatch(host, data.toString(), active, busy, assistants);
    const work = operation
      .then((reply) => {
        if (reply && !active.aborted && ws.readyState === ws.OPEN) ws.send(reply);
      })
      .finally(() => pending.delete(work));
    pending.add(work);
  });
  return async () => {
    disconnected.abort();
    await Promise.allSettled(pending);
  };
}

async function monitor(ws: WebSocket) {
  if (ws.readyState !== ws.OPEN) return;
  await new Promise<void>((resolve) => {
    const timeout = setTimeout(() => ws.terminate(), 65_000);
    ws.on("ping", () => timeout.refresh());
    ws.once("close", () => {
      clearTimeout(timeout);
      resolve();
    });
  });
}

export type DevelopmentConnection = {
  resolve: () => Promise<{ url: string; tls: ConnectionOptions }>;
  recovery: (id: string) => string;
};
type DaemonLoopOptions = {
  development?: DevelopmentConnection;
  host?: Host;
  ca?: Buffer;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
};

export async function runDaemon(
  config: Config,
  mode: Mode,
  signal: AbortSignal,
  report: (status: Status) => void,
  {
    ca,
    host,
    development,
    sleep = (ms, signal) => delay(ms, undefined, { signal }),
  }: DaemonLoopOptions = {},
) {
  const { daemonId } = config;
  const registry = host ? new Registry(host, daemonId) : undefined;
  try {
    let attempt = 0;
    while (!signal.aborted) {
      report({ mode, daemonId, state: "connecting" });
      let ws: WebSocket | undefined;
      let drain: (() => Promise<void>) | undefined;
      try {
        const current = await development?.resolve();
        ws = await connect(
          current ? { ...config, url: current.url } : config,
          signal,
          current?.tls ?? ca,
          !!host,
        );
        const peer = ws;
        await register(peer, config, () => {
          if (host && supportsRuntimes(peer.protocol))
            drain = listenForRuntimes(
              peer,
              host,
              signal,
              registry?.receive,
              registry?.observers.receive,
            );
          else if (host)
            peer.on("message", (data) => {
              if (!Buffer.isBuffer(data) || data.length > maxMessage) peer.terminate();
            });
        });
        signal.throwIfAborted();
        if (current && host && current.url !== config.url) {
          const updated = { ...config, url: current.url };
          persist(host, updated);
          config = updated;
        }
        attempt = 0;
        report({ mode, daemonId, state: "online" });
        await monitor(ws);
        throw new Diagnostic("Gateway connection lost.");
      } catch (error) {
        registry?.disconnect();
        ws?.terminate();
        await drain?.();
        if (signal.aborted) return;
        if (error instanceof Rejection && error.category === "rejectedKey") {
          await registry?.close();
          report({
            mode,
            daemonId,
            state: "action-required",
            error: development?.recovery(daemonId) ?? diagnostic(error),
          });
          // Keep the supervised process alive until an operator replaces the credentials.
          if (!signal.aborted)
            await new Promise<void>((resolve) =>
              signal.addEventListener("abort", () => resolve(), { once: true }),
            );
          return;
        }
        report({ mode, daemonId, state: "disconnected", error: diagnostic(error) });
        try {
          await sleep(backoff(attempt++), signal);
        } catch (cause) {
          if (!signal.aborted) throw cause;
        }
      }
    }
  } finally {
    await registry?.close();
  }
}
