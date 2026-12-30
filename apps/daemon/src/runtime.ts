import { setTimeout as delay } from "node:timers/promises";
import type { Credentials } from "@agent-gateway/protocol";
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

async function register(ws: WebSocket, { daemonId, key }: Credentials) {
  const auth = await exchange(ws, {
    jsonrpc: "2.0",
    id: 1,
    method: "daemon.auth",
    params: { daemonId, key },
  });
  if (auth.daemonId !== daemonId) throw new Rejection("identityMismatch");
  const reply = await exchange(ws, {
    jsonrpc: "2.0",
    id: 2,
    method: "daemon.register",
    params: { version, os: process.platform === "darwin" ? "darwin" : "linux" },
  });
  if (reply.daemonId !== daemonId) throw new Rejection("identityMismatch");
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

type RuntimeOptions = {
  ca?: Buffer;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
};

export async function runtime(
  config: Config,
  mode: Mode,
  signal: AbortSignal,
  report: (status: Status) => void,
  { ca, sleep = (ms, signal) => delay(ms, undefined, { signal }) }: RuntimeOptions = {},
) {
  const { daemonId } = config;
  let attempt = 0;
  while (!signal.aborted) {
    report({ mode, daemonId, state: "connecting" });
    let ws: WebSocket | undefined;
    try {
      ws = await connect(config, signal, ca);
      await register(ws, config);
      if (signal.aborted) return;
      attempt = 0;
      report({ mode, daemonId, state: "online" });
      await monitor(ws);
      throw new Diagnostic("Gateway connection lost.");
    } catch (error) {
      ws?.terminate();
      if (signal.aborted) return;
      if (error instanceof Rejection && error.category === "rejectedKey") {
        report({ mode, daemonId, state: "action-required", error: diagnostic(error) });
        // Keep the supervised process alive until an operator replaces the credentials.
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
}
