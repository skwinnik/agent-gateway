import { createIsolatedLookup } from "@agent-gateway/gateway-probes/isolated-lookup";
import type { RequestOptions } from "node:https";
import type { LookupFunction } from "node:net";
import type { ClientRequest } from "node:http";
import WebSocket from "ws";
import type { RawData } from "ws";
import { checkSignedHeaderSize, prepareTunnelRequest } from "./signed-request.ts";
import type { PreparedSignedRequest } from "./signed-request.ts";
import type { ProxyHeaderConfig } from "./proxy-headers.ts";
import { createRootProtocol } from "./tunnel-protocol.ts";
import { createOutbound } from "./tunnel-outbound.ts";
import type { Outbound } from "./tunnel-outbound.ts";
import type { RootProtocol } from "./tunnel-protocol.ts";
import type { HostObservationSource } from "./host-observation.ts";
import type { AttemptEvents, TunnelFailure } from "./tunnel-types.ts";

export type TunnelConnectionOptions = Readonly<{
  stateDir: string;
  origin: string;
  proxyConfig?: ProxyHeaderConfig;
  observation?: HostObservationSource;
}>;
// Internal fixture injection only; production CLI has no redirection options.
export type TunnelDialOptions = Readonly<{
  tcpPort?: number;
  lookup?: LookupFunction;
  ca?: string;
  prepare?: () => Promise<PreparedSignedRequest>;
}>;
const network: TunnelFailure = { retry: true, reason: "network" };
const protocolFailure: TunnelFailure = { retry: false, reason: "protocol" };

export function classifyUpgrade(status: number): TunnelFailure {
  if (status === 503) return { retry: true, reason: "overload" };
  if (status >= 500 && status <= 599) return network;
  return { retry: false, reason: "authentication" };
}
export function classifyClose(code: number): TunnelFailure {
  if (code === 4001) return { retry: false, reason: "superseded" };
  if (code === 4003) return { retry: false, reason: "access-revoked" };
  if ([1002, 1003, 1007, 1008, 1009, 1010].includes(code)) return protocolFailure;
  return network;
}
function classifyError(error: unknown): TunnelFailure {
  const code =
    typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
  if (typeof code === "string") {
    if (
      code.startsWith("ERR_TLS_") ||
      code.startsWith("ERR_SSL_") ||
      code.includes("CERT") ||
      code === "UNABLE_TO_VERIFY_LEAF_SIGNATURE" ||
      code === "UNABLE_TO_GET_ISSUER_CERT_LOCALLY" ||
      code === "DEPTH_ZERO_SELF_SIGNED_CERT"
    )
      return { retry: false, reason: "trust" };
    if (code.startsWith("WS_ERR_") || code.startsWith("HPE_")) return protocolFailure;
    if (
      [
        "ECONNRESET",
        "ECONNREFUSED",
        "EPIPE",
        "ETIMEDOUT",
        "ENOTFOUND",
        "EAI_AGAIN",
        "ENETUNREACH",
        "EHOSTUNREACH",
      ].includes(code)
    )
      return network;
  }
  // ws handshake errors have no stable error code. Raw messages never leave here.
  if (
    error instanceof Error &&
    /^(Invalid |Server sent |Unexpected server response|Opening handshake)/.test(error.message)
  )
    return protocolFailure;
  return network;
}
function textData(data: RawData): string {
  const bytes = Array.isArray(data)
    ? Buffer.concat(data)
    : data instanceof ArrayBuffer
      ? Buffer.from(data)
      : data;
  if (bytes.byteLength > 1_048_576) throw new Error("Message limit");
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}
function validateFinalHeaders(req: ClientRequest, hostname: string): void {
  const fields: Record<string, string> = {};
  for (const [name, value] of Object.entries(req.getHeaders())) {
    if (typeof value !== "string" && typeof value !== "number") throw new Error("Invalid headers");
    fields[name] = String(value);
  }
  if (
    fields.host !== hostname ||
    fields.upgrade?.toLowerCase() !== "websocket" ||
    fields.connection?.toLowerCase() !== "upgrade" ||
    fields["sec-websocket-version"] !== "13" ||
    !/^[A-Za-z0-9+/]{22}==$/.test(fields["sec-websocket-key"] ?? "")
  )
    throw new Error("Invalid headers");
  checkSignedHeaderSize(fields);
}

export async function runTunnelConnection(
  options: TunnelConnectionOptions,
  signal: AbortSignal,
  events: AttemptEvents,
  dial: TunnelDialOptions = {},
): Promise<TunnelFailure> {
  const dialDeadline = performance.now() + 5000;
  const resolverAbort = new AbortController();
  const resolver = createIsolatedLookup(resolverAbort.signal);
  let socket: WebSocket | undefined;
  let request: ClientRequest | undefined;
  let transportClosed: Promise<void> = Promise.resolve();
  let closed = false;
  let ending = false;
  let opened = false;
  let ready = false;
  let outbound: Outbound | undefined;
  let protocol: RootProtocol | undefined;
  let initDeadline = Infinity;
  let heartbeatDeadline = Infinity;
  const stopObservation = (): void => {
    outbound?.close();
    protocol?.close();
  };
  let expiresAt = Infinity;
  let outcome: TunnelFailure | undefined;
  let settle: () => void = () => {};
  const finished = new Promise<void>((resolve) => {
    settle = resolve;
  });
  let dialTimer: ReturnType<typeof setTimeout> | undefined;
  let initTimer: ReturnType<typeof setTimeout> | undefined;
  let heartbeatTimer: ReturnType<typeof setTimeout> | undefined;
  let expiryTimer: ReturnType<typeof setTimeout> | undefined;
  let closeTimer: ReturnType<typeof setTimeout> | undefined;
  const clearWork = (): void => {
    clearTimeout(dialTimer);
    clearTimeout(initTimer);
    clearTimeout(heartbeatTimer);
    clearTimeout(expiryTimer);
    stopObservation();
  };
  const finish = (): void => {
    if (closed) return;
    closed = true;
    clearWork();
    clearTimeout(closeTimer);
    resolverAbort.abort();
    settle();
  };
  const leaveReady = (): void => {
    stopObservation();
    if (!ready || ending || closed) return;
    ready = false;
    clearTimeout(heartbeatTimer);
    if (!signal.aborted) events.phase("closing");
  };
  // ws replies to a peer Close via close(), but emits "close" only after
  // transport cleanup. The grace period is not stable ready time.
  class HostSocket extends WebSocket {
    override close(code?: number, data?: string | Buffer): void {
      super.close(code, data);
      if (this.readyState === WebSocket.CLOSING) leaveReady();
    }
  }
  const end = (failure: TunnelFailure, code = 1000): void => {
    if (ending || closed) return;
    // A received Close already has ws's bounded grace period. Let its close
    // event classify the peer's code instead of racing it with a watchdog.
    // Local frame errors also put ws in CLOSING and must remain terminal.
    if (opened && socket?.readyState === WebSocket.CLOSING && failure.retry) {
      leaveReady();
      clearTimeout(initTimer);
      clearTimeout(heartbeatTimer);
      resolverAbort.abort();
      return;
    }
    ending = true;
    outcome = failure;
    clearWork();
    resolverAbort.abort();
    if (!signal.aborted) events.failed(failure);
    if (!socket) {
      finish();
      return;
    }
    closeTimer = setTimeout(() => {
      socket?.terminate();
    }, 2000);
    if (!opened) {
      socket.terminate();
      request?.destroy();
      return;
    }
    socket.close(code);
  };
  const rejectLateDial = (): boolean => {
    if (ending || closed) return true;
    if (!opened && performance.now() >= dialDeadline) {
      end({ retry: true, reason: "dial-timeout" });
      return true;
    }
    return false;
  };
  const abort = (): void => end(network);
  signal.addEventListener("abort", abort, { once: true });
  dialTimer = setTimeout(
    () => end({ retry: true, reason: "dial-timeout" }),
    Math.max(0, dialDeadline - performance.now()),
  );
  if (signal.aborted) abort();
  const prepare =
    dial.prepare ??
    (() => prepareTunnelRequest({ ...options, requestUrl: `${options.origin}/api/agent/tunnel` }));
  // Preparation can involve asynchronous certificate verification. Deadline and
  // shutdown do not await it; both branches consume rejection and reject late work.
  void (async () => {
    try {
      if (ending) return;
      const prepared = await prepare();
      // Synchronous storage preflight can block the timer. Promise continuations
      // must enforce the same deadline before starting any transport work.
      if (rejectLateDial()) return;
      expiresAt = prepared.credentialExpiresAt;
      const expired = (): boolean => Date.now() >= expiresAt;
      const expire = (): void => {
        if (expired()) end({ retry: false, reason: "credentials" }, 4003);
        else expiryTimer = setTimeout(expire, Math.min(2_147_483_647, expiresAt - Date.now()));
      };
      if (!Number.isFinite(expiresAt) || expired()) {
        end({ retry: false, reason: "credentials" });
        return;
      }
      expire();
      outbound = createOutbound({
        current: () => !ending && !closed && socket?.readyState === WebSocket.OPEN,
        buffered: () => socket?.bufferedAmount ?? 0,
        send(text, done) {
          if (expired()) {
            expire();
            return;
          }
          if (
            (!ready && Date.now() >= initDeadline) ||
            (ready && Date.now() >= heartbeatDeadline)
          ) {
            end(ready ? { retry: true, reason: "heartbeat-timeout" } : protocolFailure, 1002);
            return;
          }
          socket?.send(text, done);
        },
        failed: (reason) =>
          end(reason === "network" ? network : protocolFailure, reason === "network" ? 1000 : 1002),
      });
      protocol = createRootProtocol(options.observation, (message, valid) => {
        outbound?.enqueue(message, { valid });
      });
      let windowStart = Date.now();
      let messages = 0;
      const acceptInput = (): boolean => {
        if (ending || closed || socket?.readyState !== WebSocket.OPEN) return false;
        if (expired()) {
          expire();
          return false;
        }
        if ((!ready && Date.now() >= initDeadline) || (ready && Date.now() >= heartbeatDeadline)) {
          end(ready ? { retry: true, reason: "heartbeat-timeout" } : protocolFailure, 1002);
          return false;
        }
        if (Date.now() - windowStart >= 1000) {
          windowStart = Date.now();
          messages = 0;
        }
        if (++messages > 100) {
          end(protocolFailure, 1002);
          return false;
        }
        return true;
      };
      const heartbeat = (): void => {
        clearTimeout(heartbeatTimer);
        heartbeatDeadline = Date.now() + 30_000;
        heartbeatTimer = setTimeout(
          () => end({ retry: true, reason: "heartbeat-timeout" }),
          30_000,
        );
      };
      // ws 8.23.4 supports this option; @types/ws 8.18.2 does not yet declare it.
      const socketOptions: WebSocket.ClientOptions & RequestOptions & { closeTimeout: number } = {
        closeTimeout: 2000,
        servername: prepared.hostname,
        lookup: dial.lookup ?? resolver.lookup,
        ca: dial.ca,
        rejectUnauthorized: true,
        followRedirects: false,
        perMessageDeflate: false,
        autoPong: false,
        maxPayload: 1_048_576,
        maxHeaderSize: 8192,
        headers: prepared.headers,
        finishRequest(req) {
          request = req;
          req.once("socket", (transport) => {
            // CONNECTING cancellation can emit ws close before TCP/TLS close.
            transportClosed = new Promise<void>((resolve) => transport.once("close", resolve));
            if (ending || closed) transport.destroy();
          });
          try {
            validateFinalHeaders(req, prepared.hostname);
            req.end();
          } catch {
            queueMicrotask(() => end({ retry: false, reason: "configuration" }));
          }
        },
      };
      const port = dial.tcpPort === undefined ? "" : `:${dial.tcpPort}`;
      socket = new HostSocket(`wss://${prepared.hostname}${port}${prepared.target}`, socketOptions);
      socket.on("error", (error: unknown) => {
        if (!rejectLateDial()) end(classifyError(error));
      });
      socket.on("unexpected-response", (req, response) => {
        if (!rejectLateDial()) end(classifyUpgrade(response.statusCode ?? 0));
        response.destroy();
        req.destroy();
      });
      socket.on("open", () => {
        if (rejectLateDial() || signal.aborted) {
          socket?.terminate();
          return;
        }
        opened = true;
        clearTimeout(dialTimer);
        if (expired()) {
          expire();
          return;
        }
        initDeadline = Date.now() + 5000;
        events.phase("initializing");
        initTimer = setTimeout(() => {
          if (socket?.readyState === WebSocket.OPEN) end(protocolFailure, 1002);
        }, 5000);
      });
      socket.on("ping", (data: Buffer) => {
        if (!acceptInput()) return;
        if (
          !socket ||
          socket.bufferedAmount + (outbound?.size().bytes ?? 0) + data.byteLength + 14 > 4_194_304
        ) {
          end(protocolFailure, 1002);
          return;
        }
        socket.pong(data, true, (error: Error | undefined) => {
          if (error) end(network);
        });
      });
      socket.on("pong", () => {
        acceptInput();
      });
      socket.on("message", (data: RawData, binary: boolean) => {
        if (!acceptInput()) return;
        if (binary) {
          end(protocolFailure, 1002);
          return;
        }
        try {
          const result = protocol?.receive(textData(data));
          if (!result) return;
          const receivedAt = Date.now();
          const completed = (): void => {
            if (ending || closed || socket?.readyState !== WebSocket.OPEN) return;
            if (result.fatal) {
              end(protocolFailure, 1002);
              return;
            }
            if (result.initialized) {
              if (Date.now() >= initDeadline) {
                end(protocolFailure, 1002);
                return;
              }
              clearTimeout(initTimer);
              ready = true;
              events.phase("ready");
              heartbeat();
            }
          };
          if (result.ping && ready) heartbeat();
          if (result.response) {
            outbound?.enqueue(result.response, {
              heartbeat: result.ping,
              valid: result.valid,
              invalid: result.invalid,
              deadline: result.initialized ? initDeadline : receivedAt + 10_000,
              sent: completed,
            });
          } else if (result.fatal) end(protocolFailure, 1002);
        } catch {
          end(protocolFailure, 1002);
        }
      });
      socket.on("close", (code: number) => {
        if (!ending && !closed) {
          outcome =
            Date.now() >= expiresAt ? { retry: false, reason: "credentials" } : classifyClose(code);
          events.failed(outcome);
        }
        finish();
      });
    } catch {
      if (!rejectLateDial()) end({ retry: false, reason: "credentials" });
    }
  })();
  await finished;
  signal.removeEventListener("abort", abort);
  await transportClosed;
  await resolver.drained();
  return outcome ?? network;
}
