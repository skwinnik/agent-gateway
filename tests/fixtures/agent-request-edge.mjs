import { request as httpsRequest } from "node:https";
import { connect } from "node:net";
import { createServer as createTlsServer } from "node:tls";
import { performance } from "node:perf_hooks";

const limit = 16 * 1024;

export function agentRequestEdge(key, cert) {
  const sockets = new Set();
  const server = createTlsServer({ key, cert }, (incoming) => {
    sockets.add(incoming);
    incoming.once("close", () => sockets.delete(incoming));
    const upstream = connect(8080, "127.0.0.1");
    incoming.once("close", () => upstream.destroy());
    upstream.once("close", () => {
      if (!upstream.readableEnded) incoming.destroy();
    });
    upstream.once("error", () => incoming.destroy());
    incoming.pipe(upstream);
    upstream.pipe(incoming);
  });
  server.destroyConnections = () => {
    for (const socket of sockets) socket.destroy();
  };
  return server;
}

export function listenAgentEdge(server) {
  return new Promise((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      const address = server.address();
      if (!address || typeof address === "string") reject(new Error("Missing edge port"));
      else resolveListen(address.port);
    });
  });
}

export function closeAgentEdge(server) {
  return new Promise((resolveClose) => {
    server.close(resolveClose);
    server.destroyConnections();
  });
}

export function edgeRequest({ port, ca, method, target, headers, body }) {
  return new Promise((resolveRequest, reject) => {
    const outgoing = httpsRequest({
      host: "127.0.0.1",
      servername: "agent.example.test",
      port,
      ca,
      method,
      path: target,
      headers,
      agent: false,
      timeout: 5000,
    });
    const finish = (response, upgraded = false) => {
      const chunks = [];
      let bytes = 0;
      response.on("data", (part) => {
        bytes += part.length;
        if (bytes > limit) outgoing.destroy(new Error("Oversized local response"));
        else chunks.push(part);
      });
      response.on("end", () =>
        resolveRequest({
          status: response.statusCode,
          headers: response.headers,
          body: Buffer.concat(chunks).toString("utf8"),
          upgraded,
        }),
      );
    };
    outgoing.on("response", finish);
    outgoing.on("upgrade", (response, socket) => {
      socket.destroy();
      resolveRequest({
        status: response.statusCode,
        headers: response.headers,
        body: "",
        upgraded: true,
      });
    });
    outgoing.on("timeout", () => outgoing.destroy(new Error("Local edge deadline")));
    outgoing.on("error", (error) =>
      reject(new Error(`Local edge request failed (${error.code ?? error.name})`)),
    );
    outgoing.end(body);
  });
}

export function stalledEdgeRequest({ port, ca, method, target, headers }) {
  return new Promise((resolveRequest, rejectRequest) => {
    const started = performance.now();
    const outgoing = httpsRequest({
      host: "127.0.0.1",
      servername: "agent.example.test",
      port,
      ca,
      method,
      path: target,
      headers,
      agent: false,
    });
    let finished = false;
    const timer = setTimeout(() => fail(new Error("Stalled request watchdog fired")), 6500);
    function finish(status, termination) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      outgoing.destroy();
      resolveRequest({ status, termination, elapsed: performance.now() - started });
    }
    function fail(error) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      outgoing.destroy();
      rejectRequest(error);
    }
    outgoing.on("response", (response) => {
      response.resume();
      response.on("end", () => finish(response.statusCode, "response"));
      response.on("error", (error) =>
        fail(new Error(`Stalled response failed (${error.code ?? error.name})`)),
      );
    });
    outgoing.on("error", (error) => {
      if (error.code === "ECONNRESET") finish(undefined, "upstream-close");
      else fail(new Error(`Stalled request failed (${error.code ?? error.name})`));
    });
    outgoing.write(Buffer.from([0]));
  });
}
