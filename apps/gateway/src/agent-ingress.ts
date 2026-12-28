import type { IncomingMessage, ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import { performance } from "node:perf_hooks";
import { verifyAgentRequest } from "./agent-verification.ts";
import type { AgentHeader, AgentRequestKind } from "./agent-verification.ts";
import { validateAgentCredential } from "./enrollment-crypto.ts";
import type { RegistryStore } from "./registry-store.ts";

const tunnel = "/api/agent/tunnel";
const events = "/api/agent/events";

function rawHost(request: IncomingMessage): string | undefined {
  let host: string | undefined;
  for (let i = 0; i < request.rawHeaders.length; i += 2) {
    if (request.rawHeaders[i]?.toLowerCase() !== "host") continue;
    if (host !== undefined) return undefined;
    host = request.rawHeaders[i + 1];
  }
  return host;
}

function boundedHeaders(request: IncomingMessage): boolean {
  let bytes = 0;
  for (let i = 0; i < request.rawHeaders.length; i += 2) {
    bytes +=
      Buffer.byteLength(request.rawHeaders[i] ?? "") +
      Buffer.byteLength(request.rawHeaders[i + 1] ?? "") +
      4;
    if (bytes > 8192) return false;
  }
  return true;
}

function headers(request: IncomingMessage): AgentHeader[] {
  const fields: AgentHeader[] = [];
  for (let i = 0; i < request.rawHeaders.length; i += 2)
    fields.push({ name: request.rawHeaders[i] ?? "", value: request.rawHeaders[i + 1] ?? "" });
  return fields;
}

function readEvent(request: IncomingMessage, signal: AbortSignal): Promise<Uint8Array | null> {
  return new Promise((resolve) => {
    const length = request.headers["content-length"];
    if (typeof length === "string" && Number(length) > 65536) {
      resolve(null);
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    const finish = (body: Uint8Array | null) => {
      if (done) return;
      done = true;
      request.off("data", data);
      request.off("end", end);
      request.off("error", fail);
      request.off("aborted", fail);
      signal.removeEventListener("abort", fail);
      resolve(body);
    };
    const fail = () => finish(null);
    const end = () => finish(Buffer.concat(chunks));
    const data = (part: Buffer) => {
      size += part.length;
      if (size > 65536) {
        request.pause();
        finish(null);
      } else chunks.push(part);
    };
    if (signal.aborted) return finish(null);
    request.on("data", data);
    request.once("end", end);
    request.once("error", fail);
    request.once("aborted", fail);
    signal.addEventListener("abort", fail, { once: true });
  });
}

export function createAgentIngress(input: {
  authority: string;
  issuerCertificatePem: string;
  store: RegistryStore;
  stopping: () => boolean;
}) {
  let active = 0;
  async function authenticate(
    request: IncomingMessage,
    kind: AgentRequestKind,
    signal: AbortSignal,
    deadline: number,
  ): Promise<number | null> {
    if (input.stopping() || signal.aborted || performance.now() >= deadline) return null;
    if (rawHost(request) !== input.authority) return 404;
    if (!boundedHeaders(request)) return 403;
    if (active >= 64) return 403;
    active++;
    try {
      const body = kind === "event" ? await readEvent(request, signal) : undefined;
      if (kind === "event" && body === null) return signal.aborted ? null : 403;
      if (input.stopping() || signal.aborted || performance.now() >= deadline) return null;
      const proof = await verifyAgentRequest({
        kind,
        method: request.method ?? "",
        target: request.url ?? "",
        authority: input.authority,
        headers: headers(request),
        ...(kind === "event" && body !== null ? { body } : {}),
        now: Math.floor(Date.now() / 1000),
        resolvePublicKey: async (fingerprint) => {
          const credential = input.store.transaction((tx) => tx.readAgentCredential?.(fingerprint));
          if (!credential || credential.disabled) return undefined;
          return validateAgentCredential({
            ...credential,
            issuerCertificatePem: input.issuerCertificatePem,
            fingerprint,
            now: Date.now(),
          });
        },
      });
      if (!proof) return 403;
      if (input.stopping() || signal.aborted || performance.now() >= deadline) return null;
      const now = Date.now();
      const nowSeconds = Math.floor(now / 1000);
      if (
        proof.created < nowSeconds - 300 ||
        proof.created > nowSeconds + 30 ||
        proof.expires <= nowSeconds ||
        proof.expires - proof.created > 300
      )
        return 403;
      const admitted = input.store.transaction((tx) => {
        if (input.stopping() || signal.aborted || performance.now() >= deadline) return false;
        const credential = tx.readAgentCredential?.(proof.keyid);
        if (!credential || credential.disabled) return false;
        return (
          tx.admitAgentNonce?.({
            agentId: credential.agentId,
            fingerprint: proof.keyid,
            nonce: proof.nonce,
            now,
            expiresAt: proof.expires * 1000 + 30000,
          }) ?? false
        );
      });
      return admitted ? 501 : 403;
    } catch {
      return 403;
    } finally {
      active--;
    }
  }

  function gate(request: IncomingMessage, kind: AgentRequestKind): boolean {
    return kind === "event"
      ? request.method === "POST" && request.url === events
      : request.method === "GET" && request.url === tunnel;
  }

  function post(
    request: IncomingMessage,
    response: ServerResponse,
    connectionSignal: AbortSignal,
  ): Promise<void> {
    if (!gate(request, "event")) {
      response.statusCode = 404;
      response.end();
      return Promise.resolve();
    }
    const controller = new AbortController();
    const deadline = performance.now() + 5000;
    const cancel = () => controller.abort();
    response.once("close", cancel);
    connectionSignal.addEventListener("abort", cancel, { once: true });
    const timer = setTimeout(() => controller.abort(), 5000);
    const signal = controller.signal;
    return authenticate(request, "event", signal, deadline)
      .then((status) => {
        if (signal.aborted || input.stopping() || response.destroyed) {
          response.destroy();
          return;
        }
        response.setHeader("Cache-Control", "no-store");
        response.shouldKeepAlive = false;
        response.statusCode = status ?? 403;
        response.end();
      })
      .finally(() => {
        clearTimeout(timer);
        response.off("close", cancel);
        connectionSignal.removeEventListener("abort", cancel);
      });
  }

  function upgrade(
    request: IncomingMessage,
    socket: Duplex,
    head: Buffer,
    connectionSignal: AbortSignal,
  ): void {
    const controller = new AbortController();
    const deadline = performance.now() + 5000;
    const cancel = () => controller.abort();
    socket.once("close", cancel);
    connectionSignal.addEventListener("abort", cancel, { once: true });
    const timer = setTimeout(() => {
      controller.abort();
      socket.destroy();
    }, 5000);
    const finish = (status: number) => {
      if (socket.destroyed) return;
      const label = status === 501 ? "Not Implemented" : status === 404 ? "Not Found" : "Forbidden";
      socket.end(
        `HTTP/1.1 ${status} ${label}\r\nCache-Control: no-store\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`,
      );
    };
    if (!gate(request, "upgrade")) finish(404);
    else if (head.length !== 0) finish(403);
    else
      void authenticate(request, "upgrade", controller.signal, deadline)
        .then((status) => {
          if (!controller.signal.aborted && !input.stopping()) finish(status ?? 403);
          else socket.destroy();
        })
        .finally(() => {
          clearTimeout(timer);
          socket.off("close", cancel);
          connectionSignal.removeEventListener("abort", cancel);
        });
    if (!gate(request, "upgrade") || head.length !== 0) {
      clearTimeout(timer);
      socket.off("close", cancel);
      connectionSignal.removeEventListener("abort", cancel);
    }
  }
  return { post, upgrade };
}
