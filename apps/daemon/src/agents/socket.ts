import { chmodSync, lstatSync, unlinkSync } from "node:fs";
import { createConnection, createServer, type Socket } from "node:net";
import { randomUUID } from "node:crypto";
import {
  AgentError,
  gatewayDeadline,
  maxAgentMessage,
  maxAgentBody,
  maxAgentCalls,
  readReply,
  type AgentCall,
} from "@agent-gateway/protocol";
import { lock, storage, type Host } from "../local";
import type { Mode } from "../runtime";
import { dispatch } from "./operations";

function frame(socket: Socket, limit: number, receive: (text: string) => void) {
  const chunks: Buffer[] = [];
  let size = 0;
  function data(chunk: Buffer) {
    if ((size += chunk.length) > limit + 1) {
      socket.destroy();
      return;
    }
    chunks.push(chunk);
    if (!chunk.includes(10)) return;
    socket.off("data", data);
    socket.pause();
    receive(Buffer.concat(chunks).toString("utf8").trimEnd());
  }
  socket.on("data", data);
}

// Only the process holding the runtime lock can replace a stale socket.
export async function publishAgents(host: Host, mode: Mode, signal: AbortSignal) {
  const sockets = new Set<Socket>(),
    pending = new Set<Promise<void>>();
  const server = createServer((socket) => {
    if (sockets.size >= maxAgentCalls) {
      socket.destroy();
      return;
    }
    sockets.add(socket);
    const local = new AbortController();
    socket.once("close", () => {
      local.abort();
      sockets.delete(socket);
    });
    socket.on("error", () => socket.destroy());
    socket.setTimeout(5000, () => socket.destroy());
    frame(socket, maxAgentBody + 1024, (text) => {
      socket.setTimeout(gatewayDeadline);
      socket.resume();
      const work = dispatch(host, text, AbortSignal.any([signal, local.signal]))
        .then((reply) => {
          if (!socket.destroyed)
            socket.end(JSON.stringify({ mode, reply: reply && JSON.parse(reply) }) + "\n");
        })
        .finally(() => pending.delete(work));
      pending.add(work);
    });
  });
  if (lstatSync(host.agentSocket, { throwIfNoEntry: false })?.isSocket())
    unlinkSync(host.agentSocket);
  await new Promise<void>((resolve, reject) =>
    server.once("error", reject).listen(host.agentSocket, resolve),
  );
  chmodSync(host.agentSocket, 0o600);
  return async () => {
    const closed = new Promise<void>((resolve) => server.close(() => resolve()));
    for (const socket of sockets) socket.destroy();
    await Promise.allSettled([...pending, closed]);
  };
}

export function localCall(
  host: Host,
  signal: AbortSignal,
  context: (mode: Mode | "direct") => void,
): AgentCall {
  storage(host);
  return async (method, params) => {
    if (signal.aborted) throw new AgentError("cancelled");
    const info = lstatSync(host.agentSocket, { throwIfNoEntry: false });
    if (info && (!info.isSocket() || info.uid !== host.uid || info.mode & 0o077))
      throw new AgentError("busy");
    const id = randomUUID();
    const text = JSON.stringify({ jsonrpc: "2.0", id, method, params });
    if (Buffer.byteLength(text) > maxAgentBody + 1024) throw new AgentError("too_large");
    const response = await new Promise<string | undefined>((resolve, reject) => {
      let sent = false;
      const socket = createConnection({ path: host.agentSocket, signal });
      socket.setTimeout(gatewayDeadline, () => socket.destroy());
      socket.on("error", () => socket.destroy());
      socket.once("close", () => {
        if (signal.aborted) reject(new AgentError("cancelled"));
        else if (sent) reject(new AgentError("outcome_unknown"));
        else resolve(undefined);
      });
      socket.once("connect", () => {
        sent = true;
        socket.write(text + "\n");
        frame(socket, maxAgentMessage + 256, (data) => {
          resolve(data);
          socket.destroy();
        });
      });
    });
    if (response !== undefined) {
      const { reply, mode } = JSON.parse(response);
      if (reply?.id !== id || !["run", "service"].includes(mode))
        throw new AgentError("outcome_unknown");
      context(mode);
      return readReply(method, reply);
    }
    let release;
    try {
      release = lock(host, "runtime");
    } catch {
      throw new AgentError("busy");
    }
    try {
      context("direct");
      const reply = await dispatch(host, text, signal);
      return readReply(method, JSON.parse(reply!));
    } finally {
      release();
    }
  };
}
