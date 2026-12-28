export { agentRequestEdge, listenAgentEdge, closeAgentEdge } from "./tunnel-tls.ts";
import { request as httpsRequest } from "node:https";
import { performance } from "node:perf_hooks";

const limit = 16 * 1024;

export function edgeRequest({ port, ca, method, target, headers, body, bodyChunks }) {
  return new Promise((resolveRequest, reject) => {
    if (body !== undefined && bodyChunks !== undefined) {
      reject(new Error("Conflicting local request bodies"));
      return;
    }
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
    const timer = setTimeout(() => fail("Local edge deadline"), 5000);
    const fail = (message) => {
      clearTimeout(timer);
      outgoing.destroy();
      reject(new Error(message));
    };
    const finish = (response, upgraded = false) => {
      const chunks = [];
      let bytes = 0;
      response.on("data", (part) => {
        bytes += part.length;
        if (bytes > limit) fail("Oversized local response");
        else chunks.push(part);
      });
      response.on("error", () => fail("Local edge response failed"));
      response.on("end", () => {
        clearTimeout(timer);
        outgoing.destroy();
        resolveRequest({
          status: response.statusCode,
          headers: response.headers,
          body: Buffer.concat(chunks).toString("utf8"),
          upgraded,
        });
      });
    };
    outgoing.on("response", finish);
    outgoing.on("upgrade", (response, socket) => {
      clearTimeout(timer);
      socket.destroy();
      resolveRequest({
        status: response.statusCode,
        headers: response.headers,
        body: "",
        upgraded: true,
      });
    });
    outgoing.on("error", () => fail("Local edge request failed"));
    if (bodyChunks !== undefined) for (const chunk of bodyChunks) outgoing.write(chunk);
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
