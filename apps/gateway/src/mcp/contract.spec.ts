import { randomUUID } from "node:crypto";
import { expect, test } from "vite-plus/test";
import { connect, editServer, newServer, server, catalog, connection } from "./contract";

const base = { name: "Tasks", url: "https://example.test/mcp", auth: "none" };
const literal = "$ENV[KEY] $(command) {token}";
const headers = [
  { name: "X-Key", value: literal },
  { name: "X-Tenant", value: "test" },
];
const revision = randomUUID(),
  serverId = randomUUID(),
  catalogRevision = randomUUID();
test("accepts literal credentials, additional fields and retained values only on edit", () => {
  for (const settings of [
    base,
    { ...base, headers },
    { ...base, auth: "custom", headers },
    { ...base, auth: "bearer", token: literal, headers },
  ]) {
    expect(newServer.parse(settings)).toEqual(settings);
  }
  expect(editServer.parse({ revision, headers: [{ name: "X-Key" }] })).toEqual({
    revision,
    headers: [{ name: "X-Key" }],
  });
  expect(editServer.safeParse({ revision, auth: "none", token: "x" }).success).toBe(false);
});
test("rejects unsafe URLs, unsupported authentication and conflicting fields", () => {
  for (const url of [
    "file:///tmp",
    "https://@x",
    "http://u:p@x",
    "https://x?",
    "https://x#",
    "/mcp",
    "http://169.254.169.254",
    "http://0xa9fea9fe",
    "http://[::ffff:169.254.169.254]",
    "http://[fe80::1]",
    "http://metadata.google.internal.",
  ]) {
    expect(newServer.safeParse({ ...base, url }).success, url).toBe(false);
  }
  for (const extra of [
    { name: "  " },
    { auth: "oauth" },
    { command: "x" },
    { auth: "bearer" },
    { token: "x" },
    { auth: "custom", headers: [] },
    { headers: [{ name: "X-Key" }] },
    { headers: [...headers, { name: "x-key", value: "x" }] },
    { headers: [{ name: "X-Key", value: "x\r\nY: bad" }] },
  ]) {
    expect(newServer.safeParse({ ...base, ...extra }).success).toBe(false);
  }
  for (const name of [
    "authorization",
    "Accept",
    "MCP-Session-Id",
    "mcp-protocol-version",
    "Origin",
    "Host",
    "X-Forwarded-Host",
    "Content-Type",
    "Content-Length",
    "Connection",
    "Transfer-Encoding",
    "Last-Event-ID",
  ]) {
    expect(
      newServer.safeParse({ ...base, auth: "bearer", token: "x", headers: [{ name, value: "x" }] })
        .success,
      name,
    ).toBe(false);
  }
});
test("separates public metadata, catalogs and reviewed assignments", () => {
  const data = {
    ...base,
    serverId,
    revision,
    catalogRevision,
    freshness: "unloaded",
    hasToken: false,
    headers: [],
    lastCheck: null,
    toolCount: 0,
    agents: [],
  };
  expect(server.parse(data)).toEqual(data);
  expect(server.safeParse({ ...data, token: "secret" }).success).toBe(false);
  expect(server.safeParse({ ...data, headers }).success).toBe(false);
  expect(
    catalog.safeParse({
      serverId,
      catalogRevision,
      freshness: "current",
      tools: [{ name: "read", inputSchema: { type: "object" } }],
    }).success,
  ).toBe(true);
  const grant = { name: "read", level: "ask" };
  const input = { serverId, serverRevision: revision, catalogRevision, access: [grant] };
  expect(connect.parse(input)).toEqual(input);
  expect(connection.safeParse({ ...input, agentId: randomUUID(), revision }).success).toBe(true);
  for (const extra of [
    { url: base.url },
    { token: "x" },
    { runtimeId: "x" },
    { catalogRevision: undefined },
    { access: [grant, grant] },
    { access: [{ ...grant, name: "*" }] },
    { access: [{ ...grant, level: "always" }] },
  ]) {
    expect(connect.safeParse({ ...input, ...extra }).success).toBe(false);
  }
});
