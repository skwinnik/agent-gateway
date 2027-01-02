import { test, expect } from "vite-plus/test";
import { fixture, readTool } from "./fixture";
import { checkedAddress, discover, validateTools } from "./http";

test("negotiates discovery and initialization over JSON and SSE with literal headers and no calls", async () => {
  const f = await fixture();
  try {
    f.page = async (cursor) => (cursor ? { tools: [] } : { tools: [readTool], nextCursor: "next" });
    for (const modern of [false, true]) {
      f.modern = modern;
      f.stream = !modern;
      f.requests.length = 0;
      expect(await discover(f.settings, 2500)).toEqual([readTool]);
      expect(f.requests.map((r) => r.method)).toEqual([
        "server/discover",
        ...(modern ? [] : ["initialize", "notifications/initialized"]),
        "tools/list",
        "tools/list",
      ]);
      for (const r of f.requests)
        expect(r.headers).toMatchObject({
          authorization: "Bearer private-token",
          "x-key": "$KEY-literal",
        });
      if (!modern)
        expect(f.requests.at(-1)?.headers).toMatchObject({
          "mcp-session-id": "session",
          "mcp-protocol-version": f.version,
        });
    }
    f.page = async () => ({ tools: [] });
    expect(await discover(f.settings)).toEqual([]);
  } finally {
    f.close();
  }
});
test("rejects loops, duplicates, broken or remote schemas, credential echoes and excess data", async () => {
  const f = await fixture();
  try {
    for (const page of [
      { tools: [], nextCursor: "repeat" },
      { tools: [readTool, readTool] },
      {
        tools: [
          { ...readTool, inputSchema: { type: "object", properties: { x: { type: "bad" } } } },
        ],
      },
      { tools: [{ ...readTool, inputSchema: { type: "object", $ref: f.settings.url } }] },
      ...[f.settings.token, "$KEY-literal", "x".repeat(250000), "x".repeat(1050000)].map(
        (description) => ({ tools: [{ ...readTool, description }] }),
      ),
    ]) {
      f.page = async () => page;
      await expect(discover(f.settings, 2000)).rejects.toMatchObject({ code: "mcp_unavailable" });
    }
    expect(f.requests.filter((r) => r.method === "tools/call")).toEqual([]);
    expect(await validateTools([readTool], AbortSignal.timeout(2000), { id: 42 })).toBe(false);
  } finally {
    f.close();
  }
});
test("blocks unsafe resolutions, unsupported versions, redirects, authorization failures and slow pages", async () => {
  expect(checkedAddress("::ffff:169.254.169.254")).toBe(false);
  expect(checkedAddress("fe80::2")).toBe(false);
  expect(checkedAddress("127.0.0.1")).toBe(true);
  const f = await fixture();
  try {
    for (const status of [307, 401, 403]) {
      f.status = status;
      f.requests.length = 0;
      await expect(discover(f.settings, 1500)).rejects.toMatchObject({
        code: status === 307 ? "mcp_unavailable" : "mcp_auth_failed",
      });
      expect(f.requests).toHaveLength(1);
    }
    f.status = 200;
    f.version = "unsupported";
    await expect(discover(f.settings)).rejects.toMatchObject({ code: "mcp_unavailable" });
    f.version = "2025-11-25";
    f.page = () => new Promise(() => {});
    await expect(discover(f.settings, 80)).rejects.toMatchObject({ code: "timeout" });
    expect(f.requests.some((r) => r.method === "tools/call")).toBe(false);
  } finally {
    f.close();
  }
});
