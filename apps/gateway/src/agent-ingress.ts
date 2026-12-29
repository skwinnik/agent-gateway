import { X509Certificate } from "node:crypto";
import { WebSocketServer } from "ws";
import type { ServerOptions } from "ws";
import { createAgentTunnels } from "./agent-tunnels.ts";
import type { AgentAdmission, AgentTunnels } from "./agent-tunnels.ts";
import type { AgentCredential } from "./registry-store.ts";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import { performance } from "node:perf_hooks";
import { verifyAgentRequest } from "./agent-verification.ts";
import type { AgentHeader, AgentRequestKind } from "./agent-verification.ts";
import { validateAgentCredential } from "./enrollment-crypto.ts";
import type { RegistryStore } from "./registry-store.ts";

type CheckedAdmission = AgentAdmission &
  Readonly<{ proofExpiresAt: number; credential: AgentCredential }>;
export type AgentIngress = {
  post(
    request: IncomingMessage,
    response: ServerResponse,
    connectionSignal: AbortSignal,
  ): Promise<void>;
  upgrade(
    request: IncomingMessage,
    socket: Duplex,
    head: Buffer,
    connectionSignal: AbortSignal,
  ): void;
  disable(agentId: string): void;
  shutdown(): void;
};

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

function handshake(request: IncomingMessage): boolean {
  const single = (name: string): string | undefined => {
    const values = headers(request).filter((field) => field.name.toLowerCase() === name);
    return values.length === 1 ? values[0]?.value : undefined;
  };
  const key = single("sec-websocket-key");
  return (
    single("upgrade")?.toLowerCase() === "websocket" &&
    single("connection")
      ?.toLowerCase()
      .split(",")
      .some((part) => part.trim() === "upgrade") === true &&
    single("sec-websocket-version") === "13" &&
    typeof key === "string" &&
    /^[+/0-9A-Za-z]{22}==$/.test(key) &&
    Buffer.from(key, "base64").toString("base64") === key &&
    !request.rawHeaders.some(
      (field, index) =>
        index % 2 === 0 &&
        (field.toLowerCase() === "transfer-encoding" ||
          field.toLowerCase() === "sec-websocket-protocol" ||
          (field.toLowerCase() === "content-length" && request.rawHeaders[index + 1] !== "0")),
    )
  );
}

export function createAgentIngress(input: {
  authority: string;
  issuerCertificatePem: string;
  store: RegistryStore;
  stopping: () => boolean;
  tunnels?: AgentTunnels;
}): AgentIngress {
  const tunnels = input.tunnels ?? createAgentTunnels();
  // ws 8.23.4 supports this option; @types/ws 8.18.2 does not yet declare it.
  const websocketOptions: ServerOptions & { closeTimeout: number } = {
    closeTimeout: 2000,
    noServer: true,
    clientTracking: false,
    autoPong: false,
    perMessageDeflate: false,
    maxPayload: 1048576,
  };
  const websocket = new WebSocketServer(websocketOptions);
  const pending = new Set<AbortController>();
  let stopped = false;
  const stopping = () => stopped || input.stopping();
  let active = 0;
  async function authenticate(
    request: IncomingMessage,
    kind: AgentRequestKind,
    signal: AbortSignal,
    deadline: number,
  ): Promise<number | CheckedAdmission | null> {
    if (stopping() || signal.aborted || performance.now() >= deadline) return null;
    if (rawHost(request) !== input.authority) return 404;
    if (!boundedHeaders(request)) return 403;
    if (active >= 64) return kind === "upgrade" ? 503 : 403;
    active++;
    try {
      const body = kind === "event" ? await readEvent(request, signal) : undefined;
      if (kind === "event" && body === null) return signal.aborted ? null : 403;
      if (stopping() || signal.aborted || performance.now() >= deadline) return null;
      let checked: AgentCredential | undefined;
      let expiresAt = 0;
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
          const key = await validateAgentCredential({
            ...credential,
            issuerCertificatePem: input.issuerCertificatePem,
            fingerprint,
            now: Date.now(),
          });
          checked = credential;
          expiresAt = Math.min(
            Date.parse(new X509Certificate(credential.certificatePem).validTo),
            Date.parse(new X509Certificate(input.issuerCertificatePem).validTo),
          );
          return key;
        },
      });
      if (!proof || !checked) return 403;
      const verified = checked;
      if (stopping() || signal.aborted || performance.now() >= deadline) return null;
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
        if (stopping() || signal.aborted || performance.now() >= deadline) return false;
        const credential = tx.readAgentCredential?.(proof.keyid);
        if (
          !credential ||
          credential.disabled ||
          credential.agentId !== verified.agentId ||
          credential.certificatePem !== verified.certificatePem ||
          credential.spkiSha256 !== verified.spkiSha256 ||
          expiresAt <= Date.now() ||
          proof.expires * 1000 <= Date.now()
        )
          return false;
        return (
          tx.admitAgentNonce?.({
            agentId: credential.agentId,
            fingerprint: proof.keyid,
            nonce: proof.nonce,
            now: Date.now(),
            expiresAt: proof.expires * 1000 + 30000,
          }) ?? false
        );
      });
      return admitted
        ? {
            agentId: verified.agentId,
            fingerprint: proof.keyid,
            expiresAt,
            proofExpiresAt: proof.expires * 1000,
            credential: verified,
          }
        : 403;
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
    pending.add(controller);
    const deadline = performance.now() + 5000;
    const cancel = () => controller.abort();
    const timer = setTimeout(cancel, 5000);
    const cleanup = (): void => {
      pending.delete(controller);
      clearTimeout(timer);
      response.off("close", cancel);
      connectionSignal.removeEventListener("abort", cancel);
      controller.signal.removeEventListener("abort", aborted);
    };
    const aborted = (): void => {
      cleanup();
      response.destroy();
    };
    controller.signal.addEventListener("abort", aborted, { once: true });
    response.once("close", cancel);
    connectionSignal.addEventListener("abort", cancel, { once: true });
    if (connectionSignal.aborted) cancel();
    const signal = controller.signal;
    return authenticate(request, "event", signal, deadline)
      .then((status) => {
        if (signal.aborted || stopping() || response.destroyed) {
          response.destroy();
          return;
        }
        response.setHeader("Cache-Control", "no-store");
        response.shouldKeepAlive = false;
        response.statusCode = typeof status === "object" && status !== null ? 501 : (status ?? 403);
        response.end();
      })
      .finally(cleanup);
  }

  function upgrade(
    request: IncomingMessage,
    socket: Duplex,
    head: Buffer,
    connectionSignal: AbortSignal,
  ): void {
    const controller = new AbortController();
    pending.add(controller);
    const deadline = performance.now() + 5000;
    const cancel = () => controller.abort();
    const timer = setTimeout(cancel, 5000);
    const cleanup = (): void => {
      pending.delete(controller);
      clearTimeout(timer);
      socket.off("close", cancel);
      socket.off("error", cancel);
      connectionSignal.removeEventListener("abort", cancel);
      controller.signal.removeEventListener("abort", aborted);
    };
    const aborted = (): void => {
      cleanup();
      socket.destroy();
    };
    controller.signal.addEventListener("abort", aborted, { once: true });
    socket.once("close", cancel);
    socket.once("error", cancel);
    connectionSignal.addEventListener("abort", cancel, { once: true });
    if (connectionSignal.aborted) cancel();
    const finish = (status: number) => {
      if (socket.destroyed) return;
      const label =
        status === 503 ? "Service Unavailable" : status === 404 ? "Not Found" : "Forbidden";
      socket.end(
        `HTTP/1.1 ${status} ${label}\r\nCache-Control: no-store\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`,
        () => socket.destroy(),
      );
    };
    if (!gate(request, "upgrade")) finish(404);
    else if (head.length !== 0) finish(403);
    else
      void authenticate(request, "upgrade", controller.signal, deadline)
        .then((status) => {
          if (
            controller.signal.aborted ||
            stopping() ||
            socket.destroyed ||
            performance.now() >= deadline
          ) {
            socket.destroy();
            return;
          }
          if (status === null || typeof status === "number") {
            finish(status ?? 403);
            return;
          }
          if (!handshake(request)) {
            finish(403);
            return;
          }
          // This check and handleUpgrade/installation are synchronous. Nothing
          // can publish a connection while a disable or shutdown awaits a turn.
          const eligible = input.store.transaction((tx) => {
            const credential = tx.readAgentCredential?.(status.fingerprint);
            return (
              credential &&
              !credential.disabled &&
              credential.agentId === status.agentId &&
              status.expiresAt > Date.now() &&
              status.proofExpiresAt > Date.now() &&
              credential.certificatePem === status.credential.certificatePem &&
              credential.spkiSha256 === status.credential.spkiSha256
            );
          });
          if (
            !eligible ||
            stopping() ||
            controller.signal.aborted ||
            performance.now() >= deadline
          ) {
            finish(403);
            return;
          }
          if (!tunnels.canAccept(status.agentId)) {
            finish(503);
            return;
          }
          websocket.handleUpgrade(request, socket, head, (peer) => {
            if (stopping() || controller.signal.aborted || !tunnels.accept(status, peer))
              peer.terminate();
          });
        })
        .catch(() => finish(403))
        .finally(cleanup);
    if (!gate(request, "upgrade") || head.length !== 0) cleanup();
  }
  return {
    post,
    upgrade,
    disable: (agentId) => tunnels.disable(agentId),
    shutdown(): void {
      if (stopped) return;
      stopped = true;
      for (const controller of pending) controller.abort();
      pending.clear();
      tunnels.shutdown();
      websocket.close();
    },
  };
}
