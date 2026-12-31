import type { ConnectionOptions } from "node:tls";
import { validateHeaderName, validateHeaderValue } from "node:http";
import WebSocket from "ws";
import { localTLS } from "./certificate";
import {
  codes,
  endpoint,
  maxMessage,
  runtimeProtocol,
  steeringProtocol,
  sessionsProtocol,
  supportsRuntimes,
  maxRuntimeMessage,
  response,
  subprotocol,
  type Request,
  type Failure,
} from "@agent-gateway/protocol";

export type Connection = { url: string; headers: string[] };
export class Diagnostic extends Error {}
export class Rejection extends Diagnostic {
  constructor(readonly category: Failure) {
    super(
      {
        rejectedKey: "Gateway rejected the key. Request replacement credentials.",
        identityMismatch: "Gateway identity mismatch. Check the daemon ID.",
        invalidToken: "Invalid or expired token. Request a fresh command for this daemon.",
        temporary: "Gateway temporarily unavailable.",
        protocol: "Gateway rejected the protocol request.",
      }[category],
    );
  }
}
export function diagnostic(error: unknown) {
  return error instanceof Diagnostic
    ? error.message
    : "Local operation failed. Check permissions and configuration.";
}

export function options({ url, headers }: Connection) {
  if (!endpoint.safeParse(url).success)
    throw new Diagnostic("Expected a WSS URL without user information or fragments.");
  const pairs = new Map<string, string>();
  for (const field of headers) {
    const separator = field.indexOf(":");
    const name = field.slice(0, separator).toLowerCase();
    const value = field.slice(separator + 1).trim();
    try {
      if (separator < 1 || !value || /[\r\n]/.test(field)) throw Error();
      validateHeaderName(name);
      validateHeaderValue(name, value);
    } catch {
      throw new Diagnostic("Invalid header. Use Name: value on one line.");
    }
    if (/^(host|connection|upgrade|content-length|transfer-encoding)$|^sec-websocket-/.test(name))
      throw new Diagnostic("Reserved WebSocket or routing header.");
    if (pairs.has(name)) throw new Diagnostic("Duplicate header name.");
    pairs.set(name, value);
  }
  return {
    headers: Object.fromEntries(pairs),
    rejectUnauthorized: true,
    followRedirects: false,
    handshakeTimeout: 10_000,
    maxPayload: maxMessage,
    perMessageDeflate: false,
  };
}

export async function connect(
  settings: Connection,
  signal: AbortSignal,
  ca?: Buffer | ConnectionOptions,
  registration = false,
) {
  const opts = options(settings);
  signal.throwIfAborted();
  const tls = Buffer.isBuffer(ca) ? { ca } : (ca ?? localTLS(settings.url));
  const ws = new WebSocket(
    settings.url,
    registration ? [steeringProtocol, sessionsProtocol, runtimeProtocol, subprotocol] : subprotocol,
    {
      ...opts,
      ...tls,
      maxPayload: registration ? maxRuntimeMessage : maxMessage,
    },
  );
  const stop = () => ws.terminate();
  signal.addEventListener("abort", stop, { once: true });
  ws.once("close", () => signal.removeEventListener("abort", stop));
  await new Promise<void>((resolve, reject) => {
    ws.on("error", () =>
      reject(
        new Diagnostic(
          "TLS or WebSocket handshake failed. Check the endpoint, certificate and protocol.",
        ),
      ),
    );
    ws.once("unexpected-response", (_, res) => {
      const status = res.statusCode ?? 0;
      const message =
        status >= 300 && status < 400
          ? "Handshake redirect refused."
          : status === 401 || status === 403
            ? "Proxy rejected handshake (HTTP " + status + "). Check local headers."
            : "WebSocket handshake failed.";
      reject(new Diagnostic(message));
      res.destroy();
      ws.terminate();
    });
    ws.once("open", () => {
      if (ws.protocol === subprotocol || (registration && supportsRuntimes(ws.protocol))) resolve();
      else {
        reject(new Diagnostic("Incompatible gateway protocol."));
        ws.terminate();
      }
    });
  });
  return ws;
}

export function exchange(ws: WebSocket, rpc: Request, accepted?: (id: string) => void) {
  return new Promise<{ daemonId: string; key?: string }>((resolve, reject) => {
    const timer = setTimeout(lost, 10_000);
    function finish() {
      clearTimeout(timer);
      ws.off("message", receive);
      ws.off("close", lost);
    }
    function lost() {
      finish();
      reject(new Diagnostic("Gateway response lost."));
    }
    function receive(data: WebSocket.RawData, binary: boolean) {
      try {
        if (binary || !Buffer.isBuffer(data) || data.length > maxMessage) throw Error();
        const reply = response.parse(JSON.parse(data.toString()));
        if (reply.id !== rpc.id) throw Error();
        if ("error" in reply) {
          const category = (Object.keys(codes) as Failure[]).find(
            (key) => codes[key] === reply.error.code,
          );
          reject(new Rejection(category ?? "protocol"));
        } else {
          if ("key" in reply.result !== (rpc.method === "daemon.enroll")) throw Error();
          accepted?.(reply.result.daemonId);
          resolve(reply.result);
        }
        finish();
      } catch {
        lost();
      }
    }
    if (ws.readyState !== WebSocket.OPEN) return lost();
    ws.once("close", lost);
    ws.once("message", receive);
    ws.send(JSON.stringify(rpc));
  });
}
