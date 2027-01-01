import { chmodSync, lstatSync, unlinkSync } from "node:fs";
import { createConnection, createServer, type Socket } from "node:net";
import { randomUUID } from "node:crypto";
import {
  RuntimeError,
  gatewayDeadline,
  maxRuntimeMessage,
  maxRuntimeBody,
  maxRuntimeCalls,
  readReply,
  type RuntimeCall,
} from "@agent-gateway/protocol";
import { lock, storage, type Host } from "../local";
import type { Mode } from "../daemon-loop";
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

// Only the daemon lock owner can replace a stale socket.
export async function publishRuntimes(host: Host, mode: Mode, signal: AbortSignal) {
  const sockets = new Set<Socket>(),
    pending = new Set<Promise<void>>();
  const server = createServer((socket) => {
    if (sockets.size >= maxRuntimeCalls) {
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
    frame(socket, maxRuntimeBody + 1024, (text) => {
      socket.setTimeout(gatewayDeadline);
      socket.resume();
      const modern = text.startsWith("v2 ");
      const work = dispatch(
        host,
        modern ? text.slice(3) : text,
        AbortSignal.any([signal, local.signal]),
        false,
        modern,
      )
        .then((reply) => {
          if (!socket.destroyed)
            socket.end(
              JSON.stringify({
                mode,
                ...(modern && { version: 2 }),
                reply: reply && JSON.parse(reply),
              }) + "\n",
            );
        })
        .finally(() => pending.delete(work));
      pending.add(work);
    });
  });
  if (lstatSync(host.runtimeSocket, { throwIfNoEntry: false })?.isSocket())
    unlinkSync(host.runtimeSocket);
  await new Promise<void>((resolve, reject) =>
    server.once("error", reject).listen(host.runtimeSocket, resolve),
  );
  chmodSync(host.runtimeSocket, 0o600);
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
): RuntimeCall {
  storage(host);
  return async (method, params) => {
    if (signal.aborted) throw new RuntimeError("cancelled");
    const info = lstatSync(host.runtimeSocket, { throwIfNoEntry: false });
    if (info && (!info.isSocket() || info.uid !== host.uid || info.mode & 0o077))
      throw new RuntimeError("busy");
    const id = randomUUID();
    const text = JSON.stringify({ jsonrpc: "2.0", id, method, params });
    if (Buffer.byteLength(text) > maxRuntimeBody + 1024) throw new RuntimeError("too_large");
    const response = await new Promise<string | undefined>((resolve, reject) => {
      let sent = false;
      const socket = createConnection({ path: host.runtimeSocket, signal });
      socket.setTimeout(gatewayDeadline, () => socket.destroy());
      socket.on("error", () => socket.destroy());
      socket.once("close", () => {
        if (signal.aborted) reject(new RuntimeError("cancelled"));
        else if (sent) reject(new RuntimeError("outcome_unknown"));
        else resolve(undefined);
      });
      socket.once("connect", () => {
        sent = true;
        socket.write("v2 " + text + "\n");
        frame(socket, maxRuntimeMessage + 256, (data) => {
          resolve(data);
          socket.destroy();
        });
      });
    });
    if (response !== undefined) {
      const { reply, mode, version } = JSON.parse(response);
      if (version !== 2) throw new RuntimeError("busy");
      if (reply?.id !== id || !["run", "service"].includes(mode))
        throw new RuntimeError("outcome_unknown");
      context(mode);
      return readReply(method, reply, true);
    }
    let release;
    try {
      release = lock(host, "daemon");
    } catch {
      throw new RuntimeError("busy");
    }
    try {
      context("direct");
      const reply = await dispatch(host, text, signal, false, true);
      return readReply(method, JSON.parse(reply!), true);
    } finally {
      release();
    }
  };
}
