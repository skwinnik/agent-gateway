import { EventEmitter } from "node:events";
import WebSocket from "ws";
import { codes, type Request } from "@agent-gateway/protocol";
import { expect, test, vi } from "vite-plus/test";
import { diagnostic, exchange, options, Rejection } from "./connection";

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
