import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { createConnection } from "node:net";
import { expect, test } from "vite-plus/test";
import { createChannelAccessHandler, handleChannelAdmin } from "./channel-http.ts";
import { createGatewayServer } from "./serving.ts";
import type { ChannelStore, ChannelTransaction } from "./registry-store.ts";

const agent = "11111111-1111-4111-8111-111111111111";
const emptyResources = {
  "/": { body: "", contentType: "text/html" },
  "/assets/admin.css": { body: "", contentType: "text/css" },
  "/assets/admin.js": { body: "", contentType: "text/javascript" },
  "/assets/gate.svg": { body: "", contentType: "image/svg+xml" },
};
function fixture(): {
  store: ChannelStore;
  verifiers: Map<string, string>;
  chats: Map<string, string[]>;
} {
  const channels = new Map<string, { enabled: boolean; verifier: string | null }>();
  const chats = new Map<string, string[]>();
  const verifiers = new Map<string, string>();
  const tx: ChannelTransaction = {
    initializeChannels() {},
    listChannels() {
      return {
        channels: [...channels].map(([id, value]) => ({
          id,
          enabled: value.enabled,
          hasCredential: value.verifier !== null,
        })),
      };
    },
    createChannel({ id, enabled }) {
      if (channels.has(id) || channels.size >= 32) return null;
      channels.set(id, { enabled, verifier: null });
      return { id, enabled, hasCredential: false };
    },
    setChannelState({ id, enabled }) {
      const value = channels.get(id);
      if (!value) return null;
      value.enabled = enabled;
      return { id, enabled, hasCredential: value.verifier !== null };
    },
    rotateChannelCredential({ id, verifier }) {
      const value = channels.get(id);
      if (!value) return false;
      value.verifier = verifier;
      verifiers.set(id, verifier);
      return true;
    },
    createChat({ channelId, chatId }) {
      if (!channels.has(channelId) || chats.has(`${channelId}/${chatId}`)) return null;
      chats.set(`${channelId}/${chatId}`, []);
      return { channelId, chatId, agentIds: [] };
    },
    replaceChatGrants({ channelId, chatId, agentIds }) {
      const key = `${channelId}/${chatId}`;
      if (!chats.has(key)) return null;
      chats.set(key, [...agentIds].sort());
      return { channelId, chatId, agentIds: [...agentIds].sort() };
    },
    pageChats({ channelId, after, limit }) {
      if (!channels.has(channelId)) return null;
      const ids = [...chats.keys()]
        .filter((key) => key.startsWith(`${channelId}/`))
        .map((key) => key.slice(channelId.length + 1))
        .sort()
        .filter((id) => after === null || id > after);
      const selected = ids.slice(0, limit);
      return {
        items: selected.map((id) => ({ id, agentIds: chats.get(`${channelId}/${id}`) ?? [] })),
        nextAfter: ids.length > selected.length ? (selected.at(-1) ?? null) : null,
      };
    },
    checkChannelAccess({ verifier, destination, agentId, topic }) {
      const entry = [...channels].find(([, value]) => value.enabled && value.verifier === verifier);
      if (!entry) return "unauthorized";
      if (topic && topic.parentChatId !== destination) return "conflict";
      return chats.get(`${entry[0]}/${destination}`)?.includes(agentId)
        ? Object.freeze({})
        : "denied";
    },
    isCurrent() {
      return true;
    },
  };
  return {
    store: {
      transaction<T>(
        callback: (tx: ChannelTransaction) => T,
        ..._sync: T extends PromiseLike<unknown> ? [never] : []
      ): T {
        return callback(tx);
      },
    },
    verifiers,
    chats,
  };
}

test("channel administration and adapter enforce exact bodies, rotation, and origins", async () => {
  const { store, verifiers } = fixture();
  const access = createChannelAccessHandler(store);
  const server = createServer(async (request, response) => {
    const deadline = performance.now() + 2000;
    if (request.url === "/api/channel/access/check")
      await access(request, response, AbortSignal.timeout(2000), deadline, () => false);
    else
      await handleChannelAdmin({
        request,
        response,
        signal: AbortSignal.timeout(2000),
        current: { isCurrent: () => true },
        adminHost: "admin.example.test",
        store,
        deadline,
        stopping: () => false,
      });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing test port");
  const url = `http://127.0.0.1:${address.port}`;
  const post = (
    path: string,
    value: string,
    host = "admin.example.test",
    origin = "https://admin.example.test",
    authorization?: string,
  ) =>
    fetch(`${url}${path}`, {
      method: "POST",
      headers: {
        Host: host,
        Origin: origin,
        "Content-Type": "application/json",
        ...(authorization ? { Authorization: authorization } : {}),
      },
      body: value,
    });
  try {
    expect((await post("/api/admin/channels/create", '{"id":"a","enabled":true}')).status).toBe(
      200,
    );
    expect((await post("/api/admin/channels/create", '{"id":"a","enabled":true}')).status).toBe(
      409,
    );
    expect(
      (await post("/api/admin/channels/create", '{"id":"b","\\u0069d":"c","enabled":true}')).status,
    ).toBe(400);
    expect(
      (
        await post(
          "/api/admin/channels/state",
          '{"id":"a","enabled":false}',
          "admin.example.test",
          "https://other.example.test",
        )
      ).status,
    ).toBe(403);
    const rotated = await post("/api/admin/channels/credential/rotate", '{"id":"a"}');
    expect(rotated.status).toBe(200);
    const first: unknown = await rotated.json();
    if (
      typeof first !== "object" ||
      first === null ||
      !("bearer" in first) ||
      typeof first.bearer !== "string"
    )
      throw new Error("Missing bearer");
    expect(first.bearer).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(verifiers.get("a")).toBe(
      createHash("sha256").update(first.bearer, "ascii").digest("hex"),
    );
    const bearer = first.bearer;
    expect((await post("/api/admin/chats/create", '{"channelId":"a","chatId":"one"}')).status).toBe(
      200,
    );
    expect(
      (
        await post(
          "/api/admin/chats/grants/replace",
          JSON.stringify({ channelId: "a", chatId: "one", agentIds: [agent] }),
        )
      ).status,
    ).toBe(200);
    const check = () =>
      post(
        "/api/channel/access/check",
        JSON.stringify({ destination: "one", agentId: agent }),
        "channel.example.test",
        "https://other.example.test",
        `Bearer ${bearer}`,
      );
    const firstCheck = await check();
    expect(firstCheck.status).toBe(200);
    expect(await firstCheck.json()).toEqual({ allowed: true });
    expect(
      (
        await post(
          "/api/channel/access/check",
          JSON.stringify({ destination: "one", agentId: agent }),
          "channel.example.test",
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await post(
          "/api/channel/access/check",
          JSON.stringify({
            destination: "one",
            agentId: agent,
            topic: { id: "t", parentChatId: "else" },
          }),
          "channel.example.test",
          "https://other.example.test",
          `Bearer ${bearer}`,
        )
      ).status,
    ).toBe(400);
    expect((await post("/api/admin/channels/credential/rotate", '{"id":"a"}')).status).toBe(200);
    expect((await check()).status).toBe(401);
    for (let index = 0; index < 31; index++) {
      expect(
        (
          await post(
            "/api/admin/channels/create",
            JSON.stringify({ id: `c${index}`, enabled: true }),
          )
        ).status,
      ).toBe(200);
    }
    expect(
      (await post("/api/admin/channels/create", '{"id":"overflow","enabled":true}')).status,
    ).toBe(409);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("chat pages shorten to 128 KiB and advance through maximum grants", async () => {
  const { store, chats } = fixture();
  store.transaction((tx) => tx.createChannel({ id: "a", enabled: true }));
  const grants = Array.from(
    { length: 64 },
    (_, i) => `${i.toString(16).padStart(8, "0")}-0000-4000-8000-000000000000`,
  );
  for (let index = 0; index < 100; index++)
    chats.set(`a/${String(index).padStart(3, "0")}${"x".repeat(125)}`, grants);
  const server = createServer((request, response) => {
    void handleChannelAdmin({
      request,
      response,
      signal: AbortSignal.timeout(2000),
      current: { isCurrent: () => true },
      adminHost: "admin.example.test",
      store,
      deadline: performance.now() + 2000,
      stopping: () => false,
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing test port");
  try {
    const seen: string[] = [];
    let firstCount: number | null = null;
    let after: string | null = null;
    do {
      const response = await fetch(`http://127.0.0.1:${address.port}/api/admin/chats/page`, {
        method: "POST",
        headers: {
          Host: "admin.example.test",
          Origin: "https://admin.example.test",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ channelId: "a", after, limit: 100 }),
      });
      expect(response.status).toBe(200);
      const source = await response.text();
      expect(Buffer.byteLength(source)).toBeLessThanOrEqual(131072);
      const page: unknown = JSON.parse(source);
      if (
        typeof page !== "object" ||
        page === null ||
        !("items" in page) ||
        !Array.isArray(page.items) ||
        !("nextAfter" in page)
      )
        throw new Error("Invalid page");
      if (firstCount === null) firstCount = page.items.length;
      for (const item of page.items) {
        if (
          typeof item !== "object" ||
          item === null ||
          !("id" in item) ||
          typeof item.id !== "string" ||
          !("agentIds" in item) ||
          !Array.isArray(item.agentIds)
        )
          throw new Error("Invalid item");
        expect(item.agentIds).toEqual(grants);
        seen.push(item.id);
      }
      if (!(page.nextAfter === null || typeof page.nextAfter === "string"))
        throw new Error("Invalid cursor");
      after = page.nextAfter;
    } while (after !== null);
    expect(seen).toEqual([...chats.keys()].map((key) => key.slice(2)).sort());
    expect(firstCount).toBe(49);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("server gates raw adapter variants before administrative verification", async () => {
  const { store } = fixture();
  let verifications = 0;
  const resources = {
    "/": { body: "<html><body>ok</body></html>", contentType: "text/html; charset=utf-8" },
    "/assets/admin.css": { body: "", contentType: "text/css" },
    "/assets/admin.js": { body: "", contentType: "text/javascript" },
    "/assets/gate.svg": { body: "", contentType: "image/svg+xml" },
  };
  const server = createGatewayServer({
    revision: "a".repeat(40),
    resources,
    admin: {
      host: "admin.example.test",
      issuer: "https://team.cloudflareaccess.com",
      audience: "a".repeat(64),
      email: "admin@example.test",
    },
    coordinator: {
      async verify() {
        verifications++;
        return { isCurrent: () => true };
      },
      shutdown() {},
    },
    storageMode: "configured",
    isStopping: () => false,
    channel: { host: "channel.example.test", store },
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing test port");
  const raw = (target: string, headerLines: string, method = "POST") =>
    new Promise<string>((resolve, reject) => {
      const socket = createConnection({ port: address.port, host: "127.0.0.1" });
      let response = "";
      socket.setTimeout(2000, () => socket.destroy(new Error("Timeout")));
      socket.on("connect", () =>
        socket.write(
          `${method} ${target} HTTP/1.1\r\n${headerLines}Connection: close\r\nContent-Length: 0\r\n\r\n`,
        ),
      );
      socket.on("data", (part: Buffer) => {
        response += part.toString("utf8");
      });
      socket.once("end", () => resolve(response));
      socket.once("error", reject);
    });
  try {
    for (const target of [
      "/api/channel/access/check?",
      "/api/channel/access/check/",
      "/api/channel/access/%63heck",
      "/api/CHANNEL/access/check",
      "http://channel.example.test/api/channel/access/check",
    ]) {
      expect(await raw(target, "Host: channel.example.test\r\n")).toMatch(/^HTTP\/1\.1 404 /);
    }
    expect(await raw("/api/channel/access/check", "Host: other.example.test\r\n")).toMatch(
      /^HTTP\/1\.1 404 /,
    );
    expect(
      await raw(
        "/api/channel/access/check",
        "Host: channel.example.test\r\nHost: channel.example.test\r\n",
      ),
    ).toMatch(/^HTTP\/1\.1 404 /);
    expect(
      await raw(
        "/api/channel/access/check",
        "Host: channel.example.test\r\nAuthorization: Bearer bad\r\nAuthorization: Bearer bad\r\n",
      ),
    ).toMatch(/^HTTP\/1\.1 401 /);
    expect(await raw("/api/admin/channels", "Host: channel.example.test\r\n")).toMatch(
      /^HTTP\/1\.1 404 /,
    );
    expect(verifications).toBe(0);
    const html = await raw(
      "/",
      "Host: admin.example.test\r\nCf-Access-Jwt-Assertion: synthetic\r\n",
      "GET",
    );
    expect(html).toContain('<html data-channels="enabled">');
    expect(html).not.toContain('data-registry="enabled"');
    expect(verifications).toBe(1);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("channel-only server marks generic misses no-store before reading bodies", async () => {
  const { store } = fixture();
  const server = createGatewayServer({
    revision: "a".repeat(40),
    resources: emptyResources,
    admin: null,
    coordinator: null,
    storageMode: "configured",
    isStopping: () => false,
    channel: { host: "channel.example.test", store },
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing test port");
  const raw = (target: string, method: string, host: string) =>
    new Promise<string>((resolve, reject) => {
      const socket = createConnection({ port: address.port, host: "127.0.0.1" });
      let received = "";
      socket.setTimeout(2000, () => socket.destroy(new Error("Timeout")));
      socket.on("connect", () =>
        socket.write(
          `${method} ${target} HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\nContent-Length: 8\r\n\r\n{`,
        ),
      );
      socket.on("data", (part: Buffer) => {
        received += part.toString("utf8");
      });
      socket.once("end", () => resolve(received));
      socket.once("error", reject);
    });
  try {
    for (const target of [
      "/api/channel/access/check?",
      "/api/channel/access/check/",
      "/api/channel/access/%63heck",
    ]) {
      const reply = await raw(target, "POST", "channel.example.test");
      expect(reply).toMatch(/^HTTP\/1\.1 404 /);
      expect(reply).toMatch(/\r\nCache-Control: no-store\r\n/i);
      expect(reply.split("\r\n\r\n")[1]).toBe("");
    }
    const adminMiss = await raw("/api/admin/channels?x=1", "GET", "admin.example.test");
    expect(adminMiss).toMatch(/^HTTP\/1\.1 404 /);
    expect(adminMiss).toMatch(/\r\nCache-Control: no-store\r\n/i);
    expect(adminMiss.split("\r\n\r\n")[1]).toBe("");
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("channel access closes unfinished bodies after pre-body denial and deadline", async () => {
  const { store } = fixture();
  const server = createGatewayServer({
    revision: "a".repeat(40),
    resources: emptyResources,
    admin: null,
    coordinator: null,
    storageMode: "configured",
    isStopping: () => false,
    channel: { host: "channel.example.test", store },
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing test port");
  const partial = (authorization: string, host = "channel.example.test") =>
    new Promise<string>((resolve, reject) => {
      const socket = createConnection({ port: address.port, host: "127.0.0.1" });
      let received = "";
      socket.setTimeout(6500, () => socket.destroy(new Error("Timeout")));
      socket.on("connect", () =>
        socket.write(
          "POST /api/channel/access/check HTTP/1.1\r\n" +
            `Host: ${host}\r\n` +
            `Authorization: Bearer ${authorization}\r\n` +
            "Content-Type: application/json\r\n" +
            "Connection: close\r\nContent-Length: 8\r\n\r\n{",
        ),
      );
      socket.on("data", (part: Buffer) => {
        received += part.toString("utf8");
      });
      socket.once("end", () => resolve(received));
      socket.once("error", reject);
    });
  try {
    const wrongHost = await partial("bad", "other.example.test");
    expect(wrongHost).toMatch(/^HTTP\/1\.1 404 /);
    expect(wrongHost).toMatch(/\r\nCache-Control: no-store\r\n/i);
    expect(wrongHost.split("\r\n\r\n")[1]).toBe("");
    const denied = await partial("bad");
    expect(denied).toMatch(/^HTTP\/1\.1 401 /);
    expect(denied).toMatch(/\r\nCache-Control: no-store\r\n/i);
    expect(denied.split("\r\n\r\n")[1]).toBe("");
    const timedOut = await partial("A".repeat(43));
    expect(timedOut).toMatch(/^HTTP\/1\.1 503 /);
    expect(timedOut).toMatch(/\r\nCache-Control: no-store\r\n/i);
    expect(timedOut.split("\r\n\r\n")[1]).toBe("");
    expect(await partial("bad")).toMatch(/^HTTP\/1\.1 401 /);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}, 8000);

test("channel handlers fail closed on deadline, shutdown, and stale Access", async () => {
  const { store } = fixture();
  let stopping = false;
  let current = true;
  const server = createServer((request, response) => {
    const channelRequest = request.url === "/api/channel/access/check";
    if (channelRequest) {
      void createChannelAccessHandler(store)(
        request,
        response,
        AbortSignal.abort(),
        performance.now() - 1,
        () => stopping,
      );
    } else {
      void handleChannelAdmin({
        request,
        response,
        signal: AbortSignal.timeout(1000),
        current: { isCurrent: () => current },
        adminHost: "admin.example.test",
        store,
        deadline: performance.now() + 1000,
        stopping: () => stopping,
      });
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing test port");
  const get = () =>
    fetch(`http://127.0.0.1:${address.port}/api/admin/channels`, {
      headers: { Host: "admin.example.test" },
    });
  try {
    current = false;
    expect((await get()).status).toBe(403);
    current = true;
    stopping = true;
    expect((await get()).status).toBe(503);
    const result = await fetch(`http://127.0.0.1:${address.port}/api/channel/access/check`, {
      method: "POST",
      headers: {
        Host: "channel.example.test",
        Authorization: `Bearer ${"A".repeat(43)}`,
        "Content-Type": "application/json",
      },
      body: "{}",
    });
    expect(result.status).toBe(503);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
