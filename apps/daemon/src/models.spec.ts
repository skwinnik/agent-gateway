import { once } from "node:events";
import { createServer, type IncomingMessage } from "node:http";
import { maxRuntimeMessage, modelsReply, type ProviderSettings } from "@agent-gateway/protocol";
import { expect, onTestFinished, test } from "vite-plus/test";
import { dispatchModels } from "./models";

async function fixture() {
  const requests: IncomingMessage[] = [];
  let cancelled = 0;
  const server = createServer((req, res) => {
    requests.push(req);
    switch (req.url) {
      case "/nested/v1/models":
        return res.end(
          JSON.stringify({
            data: [
              { id: "Team/chat", owner: "private-key" },
              { id: "bad id" },
              {},
              null,
              { id: "Team/chat" },
              { id: "team/chat" },
              { id: "x".repeat(257) },
            ],
          }),
        );
      case "/empty/models":
        return res.end('{"data":[]}');
      case "/redirect/models":
        return res.writeHead(307, { Location: "/leaked" }).end();
      case "/auth/models":
        return res.writeHead(403).end("private-key");
      case "/bad/models":
        return res.end("{");
      case "/missing/models":
        return res.end("{}");
      case "/large/models":
        return res.end(" ".repeat(maxRuntimeMessage) + '{"data":[]}');
      case "/echo/models":
        return res.end('{"data":[{"id":"private-key"}]}');
      case "/header/models":
        return res.end('{"data":[{"id":"$TOKEN"}]}');
      case "/hang/models":
        res.on("close", () => {
          cancelled++;
        });
        res.write("{");
        return;
      default:
        res.writeHead(500).end("private-key");
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  const address = server.address();
  if (!address || typeof address === "string") throw Error();
  const { port } = address;
  const controller = new AbortController();
  async function lookup(path: string, options: Partial<ProviderSettings> = {}, timeout?: number) {
    const params: ProviderSettings = {
      baseUrl: "http://127.0.0.1:" + port + "/" + path + "///",
      key: "private-key",
      auth: { mode: "bearer" },
      headers: [
        { name: "X-Proxy", value: "$TOKEN" },
        { name: "X-Literal", value: "!command" },
      ],
      ...options,
    };
    const id = crypto.randomUUID();
    const text = await dispatchModels(
      { id, jsonrpc: "2.0", method: "providers.models", params },
      controller.signal,
      false,
      timeout,
    );
    if (!text) return;
    expect(text).not.toMatch(/private-key|TOKEN|command/);
    const reply = modelsReply.parse(JSON.parse(text));
    expect(reply.id).toBe(id);
    return "result" in reply ? reply.result.models : reply.error.data;
  }
  return { requests, lookup, controller, cancelled: () => cancelled };
}

test("lists directly with Pi headers, keeping distinct valid IDs in order", async () => {
  const { lookup, requests } = await fixture();
  for (const [options, authorization, apiKey, custom] of [
    [{}, "Bearer private-key", undefined, undefined],
    [{ auth: { mode: "api-key" } }, undefined, "private-key", undefined],
    [
      { auth: { mode: "custom", name: "X-Model", prefix: "Token " } },
      undefined,
      undefined,
      "Token private-key",
    ],
    [{ auth: { mode: "none" }, key: null }, undefined, undefined, undefined],
  ] as const) {
    expect(await lookup("nested/v1", options)).toEqual(["Team/chat", "team/chat"]);
    const request = requests.at(-1)!;
    expect(request.method).toBe("GET");
    expect(request.headers.authorization).toBe(authorization);
    expect(request.headers["x-api-key"]).toBe(apiKey);
    expect(request.headers["x-model"]).toBe(custom);
    expect(request.headers["x-proxy"]).toBe("$TOKEN");
    expect(request.headers["x-literal"]).toBe("!command");
  }
  expect(requests.map((r) => r.url)).toEqual(Array(4).fill("/nested/v1/models"));
});

test("distinguishes empty lists, denied access and unusable results without following redirects", async () => {
  const { lookup, requests } = await fixture();
  expect(await lookup("empty")).toEqual([]);
  expect(await lookup("auth")).toBe("provider_auth_failed");
  for (const path of ["redirect", "bad", "missing", "large", "echo", "header", "error"])
    expect(await lookup(path)).toBe("provider_models_unavailable");
  expect(requests).toHaveLength(9);
});

test("aborts in-flight reads on disconnect", async () => {
  const { lookup, requests, controller, cancelled } = await fixture();
  const pending = lookup("hang");
  await expect.poll(() => requests.length).toBe(1);
  controller.abort();
  expect(await pending).toBeUndefined();
  await expect.poll(cancelled).toBe(1);
});

test("bounds a stalled response", async () => {
  const { lookup } = await fixture();
  expect(await lookup("hang", {}, 100)).toBe("timeout");
});
