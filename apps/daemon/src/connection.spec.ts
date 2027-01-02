import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:https";
import { once, EventEmitter } from "node:events";
import { join } from "node:path";
import WebSocket, { WebSocketServer } from "ws";
import {
  steeringProtocol,
  assistantsProtocol,
  debugProtocol,
  modelsProtocol,
  mcpProtocol,
  supportsSessions,
  supportsSteering,
  sessionsProtocol,
  supportsRuntimes,
  runtimeProtocol,
  subprotocol,
  codes,
  type Request,
} from "@agent-gateway/protocol";
import { testHost } from "./runtimes/test-host";
import { listenForRuntimes, register } from "./daemon-loop";
import { expect, test, vi } from "vite-plus/test";
import { connect, diagnostic, exchange, options, Rejection } from "./connection";

const headers = ["Authorization: Bearer private", "X-Access: second:a:b"];
const url = "wss://gateway.example.com/ws";

test("rejects unsafe URLs and invalid or reserved headers without echoing values", () => {
  for (const input of [
    "ws://example.com",
    "wss://a:b@gateway",
    "wss://example.com/path#",
    "https://example.com",
  ])
    expect(() => options({ url: input, headers })).toThrow("WSS");
  for (const field of [
    "no colon",
    "broken name: private",
    "X: private\n",
    "X:\rprivate",
    "X:",
    "x-access: private",
    ...[
      "Host",
      "Connection",
      "Upgrade",
      "Sec-WebSocket-Foo",
      "Content-Length",
      "Transfer-Encoding",
    ].map((name) => name + ": private"),
  ]) {
    const parse = () => options({ url, headers: [...headers, field] });
    expect(parse).toThrow(/Invalid|Reserved|Duplicate/);
    expect(parse).not.toThrow(/private/);
  }
});

test("normalizes header names, preserves embedded colons and requires verified TLS", () => {
  expect(options({ url, headers })).toMatchObject({
    headers: { authorization: "Bearer private", "x-access": "second:a:b" },
    rejectUnauthorized: true,
    followRedirects: false,
  });
});

const rpc: Request = {
  jsonrpc: "2.0",
  id: 1,
  method: "daemon.enroll",
  params: { token: "st_" + "a".repeat(43) },
};

function reply(body: object) {
  const socket = Object.assign(new EventEmitter() as WebSocket, {
    readyState: WebSocket.OPEN,
    send: vi.fn(),
  });
  const result = exchange(socket, rpc);
  socket.emit(
    "message",
    Buffer.from(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, ...body })),
    false,
  );
  return result;
}

test("enrollment requires credentials and a matching request ID", async () => {
  const daemonId = crypto.randomUUID();
  const result = { daemonId, key: "dk_" + "a".repeat(43) };
  await expect(reply({ result })).resolves.toEqual(result);
  await expect(reply({ id: 2, result })).rejects.toThrow("response lost");
  await expect(reply({ result: { daemonId } })).rejects.toThrow("response lost");
});

test("diagnostics use only local messages for gateway and unexpected errors", async () => {
  const error = { code: codes.invalidToken, message: "private token" };
  await expect(reply({ error })).rejects.toEqual(new Rejection("invalidToken"));
  expect(diagnostic(new Error("private token"))).not.toContain("private");
});
test.each([
  "early",
  "legacy",
  "extended",
  "sessions",
  "earlySession",
  "enroll",
  "steering",
  "filtered",
  "assistants",
  "debug",
  "models",
  "mcp",
  "filteredModels",
])("real WSS %s peer, including requests adjacent to the acknowledgment", async (scenario) => {
  const host = testHost();
  const cert = join(host.home, "cert"),
    key = join(host.home, "key");
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-keyout",
      key,
      "-out",
      cert,
      "-subj",
      "/CN=localhost",
      "-days",
      "1",
    ],
    { stdio: "ignore" },
  );
  const ca = readFileSync(cert);
  const server = createServer({ cert: ca, key: readFileSync(key) });
  const wss = new WebSocketServer({
    server,
    handleProtocols: (offers) => {
      expect([...offers]).toEqual(
        scenario === "enroll"
          ? [subprotocol]
          : [
              mcpProtocol,
              debugProtocol,
              modelsProtocol,
              assistantsProtocol,
              steeringProtocol,
              sessionsProtocol,
              runtimeProtocol,
              subprotocol,
            ],
      );
      if (scenario === "mcp") return [...offers][0];
      offers.delete(mcpProtocol);
      if (scenario === "debug") return [...offers][0];
      offers.delete(debugProtocol);
      if (scenario === "assistants") return assistantsProtocol;
      if (scenario === "filtered" || scenario === "filteredModels") offers.delete(modelsProtocol);
      if (scenario === "filtered") offers.delete(assistantsProtocol);
      if (scenario === "steering") return steeringProtocol;
      if (scenario === "models" || scenario === "filteredModels" || scenario === "filtered")
        return [...offers][0];
      if (scenario.includes("Session") || scenario === "sessions") return sessionsProtocol;
      const supported = scenario === "legacy" ? "agent-gateway.v1.agents" : runtimeProtocol;
      return offers.has(supported) ? supported : subprotocol;
    },
  });
  const credentials = { daemonId: crypto.randomUUID(), key: "dk_" + "x".repeat(43) };
  const runtime = {
    jsonrpc: "2.0",
    id: crypto.randomUUID(),
    method: "runtimes.list",
    params: {},
  };
  const observed: unknown[] = [];
  wss.on("connection", (ws) =>
    ws.on("message", (data) => {
      if (!Buffer.isBuffer(data)) throw Error();
      const rpc = JSON.parse(data.toString());
      if (!rpc.method) {
        observed.push(rpc);
        return;
      }
      const ack = JSON.stringify({
        jsonrpc: "2.0",
        id: rpc.id,
        result: { daemonId: credentials.daemonId },
      });
      if (rpc.method === "daemon.auth") return ws.send(ack);
      if (scenario !== "early" && scenario !== "earlySession") ws.send(ack);
      if (supportsSessions(ws.protocol))
        ws.send(
          JSON.stringify({
            jsonrpc: "2.0",
            method: "sessions.hello",
            params: { daemonId: credentials.daemonId, generation: 1 },
          }),
        );
      if (scenario !== "legacy") ws.send(JSON.stringify(runtime));
    }),
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw Error();
  const signal = AbortSignal.timeout(3500);
  const ws = await connect(
    { url: "wss://localhost:" + address.port, headers: [] },
    signal,
    ca,
    scenario !== "enroll",
  );
  try {
    if (scenario === "enroll") {
      expect(ws.protocol).toBe(subprotocol);
      return;
    }
    expect(ws.protocol).toBe(
      scenario === "mcp"
        ? mcpProtocol
        : scenario === "debug"
          ? debugProtocol
          : scenario === "models"
            ? modelsProtocol
            : scenario === "assistants" || scenario === "filteredModels"
              ? assistantsProtocol
              : scenario === "steering" || scenario === "filtered"
                ? steeringProtocol
                : scenario === "sessions" || scenario === "earlySession"
                  ? sessionsProtocol
                  : scenario === "legacy"
                    ? subprotocol
                    : runtimeProtocol,
    );
    writeFileSync(host.runtimes, "invalid", { mode: 0o600 });
    const receive = vi.fn();
    const ready = vi.fn(() => {
      if (supportsRuntimes(ws.protocol)) listenForRuntimes(ws, host, signal, receive);
    });
    if (scenario === "early" || scenario === "earlySession") {
      await expect(register(ws, credentials, ready)).rejects.toThrow("lost");
      expect(ready).not.toHaveBeenCalled();
    } else await register(ws, credentials, ready);
    if (scenario === "extended" || scenario === "sessions" || supportsSteering(ws.protocol))
      await expect
        .poll(() => observed[0])
        .toMatchObject({ id: runtime.id, error: { data: "invalid_config" } });
    else expect(observed).toEqual([]);
    if (scenario !== "earlySession" && supportsSessions(ws.protocol))
      expect(receive).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ method: "sessions.hello" }),
        expect.any(Function),
        supportsSteering(ws.protocol),
        scenario === "mcp" ? expect.any(Function) : undefined,
      );
    else expect(receive).not.toHaveBeenCalled();
  } finally {
    ws.terminate();
    wss.close();
    server.close();
  }
});
