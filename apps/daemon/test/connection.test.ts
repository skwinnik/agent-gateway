import { test, expect } from "vite-plus/test";
import { createServer } from "node:https";
import { WebSocketServer } from "ws";
import { connect, exchange, options } from "../src/connection";
import { gateway, proxy, certificate, listen } from "../../gateway/test/fixture";
import { configure } from "../src/enroll";
import { home } from "./home";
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

test("proxy receives both headers on enrollment and authentication, TLS and HTTP failures stay local", async () => {
  const g = await gateway();
  const p = await proxy(g);
  const target = { url: p.url, headers };
  const { signal } = new AbortController();
  const token = g.store.issue(g.store.create("Host"));
  await expect(connect(target, signal)).rejects.toThrow("TLS");
  for (const code of [301, 302, 307, 401, 403]) {
    p.reject(code);
    const error = await connect(target, signal, g.tls.cert).catch((e) => e);
    expect(error.message).toContain(code < 400 ? "redirect" : "HTTP " + code);
    expect(error.message).not.toMatch(/hidden|private|secret/);
  }
  expect(p.headers).toHaveLength(5);
  p.reject(0);
  const ws = await connect(target, signal, g.tls.cert);
  const result = await exchange(ws, {
    jsonrpc: "2.0",
    id: 1,
    method: "daemon.enroll",
    params: { token },
  });
  const runtime = await connect(target, signal, g.tls.cert);
  expect(
    await exchange(runtime, {
      jsonrpc: "2.0",
      id: 2,
      method: "daemon.auth",
      params: { daemonId: result.daemonId, key: result.key! },
    }),
  ).toEqual({ daemonId: result.daemonId });
  runtime.terminate();
  expect(p.headers).toHaveLength(7);
  for (const handshake of p.headers) {
    expect(handshake.authorization).toBe("Bearer private");
    expect(handshake["x-access"]).toBe("second:a:b");
  }
});

test("an upgrade without the negotiated subprotocol receives no enrollment message", async () => {
  const tls = certificate();
  const server = createServer(tls);
  const wss = new WebSocketServer({ server, handleProtocols: () => false });
  let received = false;
  wss.on("connection", (ws) =>
    ws.on("message", () => {
      received = true;
    }),
  );
  const port = await listen(server);
  try {
    const settings = { url: "wss://127.0.0.1:" + port, headers: [], token: "st_" + "x".repeat(43) };
    await expect(
      configure(home(), settings, new AbortController().signal, tls.cert),
    ).rejects.toThrow("handshake");
    expect(received).toBe(false);
  } finally {
    wss.close();
    server.close();
  }
});
