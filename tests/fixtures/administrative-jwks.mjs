import { createServer } from "node:http";
import { EventEmitter } from "node:events";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";

export async function keyService(keys) {
  const events = new EventEmitter();
  const sockets = new Set();
  const pending = new Set();
  const partialBodies = new WeakSet();
  let calls = 0;
  let behavior = { keys };
  const server = createServer((request, response) => {
    calls++;
    pending.add(response);
    response.once("close", () => pending.delete(response));
    events.emit("request");
    if (
      request.method !== "GET" ||
      request.url !== "/cdn-cgi/access/certs" ||
      request.headers.authorization ||
      request.headers.cookie ||
      request.headers["cf-access-jwt-assertion"]
    ) {
      response.writeHead(400).end();
      return;
    }
    if (behavior.disconnect) {
      response.destroy();
      return;
    }
    if (behavior.hold === "headers") return;
    response.writeHead(behavior.status || 200, {
      "Content-Type": "application/json",
      ...behavior.headers,
    });
    if (behavior.hold === "body") {
      partialBodies.add(response);
      response.write("{");
      return;
    }
    if (behavior.chunks) {
      for (const chunk of behavior.chunks) response.write(chunk);
      response.end();
    } else response.end(behavior.body ?? JSON.stringify({ keys: behavior.keys }));
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.once("close", () => {
      sockets.delete(socket);
      if (!sockets.size) events.emit("idle");
    });
  });
  await new Promise((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolveListen);
  });
  return {
    events,
    calls: () => calls,
    active: () => sockets.size,
    async idle() {
      if (!sockets.size) return true;
      let timer;
      let listener;
      try {
        return await new Promise((resolveIdle) => {
          listener = () => resolveIdle(true);
          events.once("idle", listener);
          timer = setTimeout(() => resolveIdle(false), 250);
        });
      } finally {
        clearTimeout(timer);
        events.removeListener("idle", listener);
      }
    },
    port: server.address().port,
    set: (next) => {
      behavior = next;
    },
    release: (next = { keys }) => {
      for (const response of pending) {
        const body = JSON.stringify(next);
        response.end(partialBodies.has(response) ? body.slice(1) : body);
      }
    },
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolveClose) => server.close(resolveClose));
      events.removeAllListeners();
    },
  };
}
export function transportEnvironment(service) {
  return {
    NODE_OPTIONS: `--require=${resolve("tests/fixtures/administrative-transport.cjs")}`,
    ADMIN_TEST_PORT: String(service.port),
  };
}
export function controller(child) {
  const events = new EventEmitter();
  const counts = { cert: 0, dns: 0, egress: 0, incoming: 0, headers: 0 };
  const waiting = new Map();
  const onMessage = (message) => {
    if (message.administrative === "ack") {
      waiting.get(message.id)?.(message);
      waiting.delete(message.id);
    } else if (Object.hasOwn(counts, message.administrative)) {
      counts[message.administrative]++;
      events.emit(message.administrative);
    }
  };
  child.child.on("message", onMessage);
  return {
    counts,
    events,
    advance(values = {}) {
      const id = randomUUID();
      return new Promise((resolveAck, reject) => {
        const timer = setTimeout(() => {
          waiting.delete(id);
          reject(new Error("Clock acknowledgment deadline"));
        }, 1000);
        const finish = (message, error) => {
          clearTimeout(timer);
          waiting.delete(id);
          if (error) reject(new Error("Clock control unavailable"));
          else resolveAck(message);
        };
        waiting.set(id, finish);
        child.child.send({ administrative: "control", id, ...values }, (error) => {
          if (error) finish(undefined, error);
        });
      });
    },
    close() {
      for (const finish of waiting.values()) finish(undefined, new Error("Control closed"));
      child.child.removeListener("message", onMessage);
      events.removeAllListeners();
    },
  };
}
