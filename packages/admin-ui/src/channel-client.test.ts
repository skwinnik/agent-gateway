import { expect, test, vi } from "vite-plus/test";
import {
  createChannel,
  createChat,
  listChannels,
  pageChats,
  replaceChatGrants,
  rotateChannelCredential,
  setChannelState,
  type ChannelWork,
} from "./channel-client.ts";
const agent = "11111111-1111-4111-8111-111111111111";
const bearer = "A".repeat(42) + "E";
const response = (value: unknown): Response =>
  new Response(JSON.stringify(value), { headers: { "content-type": "application/json" } });
const work = (): ChannelWork => ({
  controller: new AbortController(),
  deadline: performance.now() + 5000,
  reader: null,
});
test("channel client sends exact same-origin wire shapes", async () => {
  const replies: unknown[] = [
    { channels: [{ id: "alpha-1", enabled: true, hasCredential: false }] },
    { id: "alpha-1", enabled: true, hasCredential: false },
    { id: "alpha-1", enabled: false, hasCredential: false },
    { id: "alpha-1", bearer },
    { channelId: "alpha-1", chatId: "chat.1", agentIds: [] },
    { channelId: "alpha-1", chatId: "chat.1", agentIds: [agent] },
    { items: [{ id: "chat.1", agentIds: [agent] }], nextAfter: "chat.1" },
  ];
  const request = vi.fn<typeof fetch>(async () => response(replies.shift()));
  await listChannels(work(), request);
  await createChannel(work(), "alpha-1", true, request);
  await setChannelState(work(), "alpha-1", false, request);
  await rotateChannelCredential(work(), "alpha-1", request);
  await createChat(work(), "alpha-1", "chat.1", request);
  await replaceChatGrants(work(), "alpha-1", "chat.1", [agent], request);
  await pageChats(work(), "alpha-1", null, 100, request);
  expect(
    request.mock.calls.map(([path, init]) => [path, init?.method, init?.body ?? null]),
  ).toEqual([
    ["/api/admin/channels", "GET", null],
    ["/api/admin/channels/create", "POST", JSON.stringify({ id: "alpha-1", enabled: true })],
    ["/api/admin/channels/state", "POST", JSON.stringify({ id: "alpha-1", enabled: false })],
    ["/api/admin/channels/credential/rotate", "POST", JSON.stringify({ id: "alpha-1" })],
    ["/api/admin/chats/create", "POST", JSON.stringify({ channelId: "alpha-1", chatId: "chat.1" })],
    [
      "/api/admin/chats/grants/replace",
      "POST",
      JSON.stringify({ channelId: "alpha-1", chatId: "chat.1", agentIds: [agent] }),
    ],
    [
      "/api/admin/chats/page",
      "POST",
      JSON.stringify({ channelId: "alpha-1", after: null, limit: 100 }),
    ],
  ]);
  for (const [, init] of request.mock.calls) {
    expect(init?.mode).toBe("same-origin");
    expect(init?.cache).toBe("no-store");
    expect(init?.redirect).toBe("error");
    expect(init?.headers === undefined || !("Origin" in init.headers)).toBe(true);
  }
});
test("short pages advance on nextAfter and preserve complete grants", async () => {
  const requests: string[] = [];
  const request: typeof fetch = async (_path, init) => {
    if (typeof init?.body !== "string") throw new Error("Missing body");
    const body: unknown = JSON.parse(init.body);
    if (!body || typeof body !== "object" || !("after" in body)) throw new Error("Missing cursor");
    requests.push(String(body.after));
    return response(
      body.after === null
        ? { items: [{ id: "a", agentIds: [agent] }], nextAfter: "a" }
        : { items: [{ id: "b", agentIds: [] }], nextAfter: null },
    );
  };
  const first = await pageChats(work(), "alpha", null, 100, request);
  const second = await pageChats(work(), "alpha", first.nextAfter, 100, request);
  expect(requests).toEqual(["null", "a"]);
  expect([...first.items, ...second.items].map((item) => item.id)).toEqual(["a", "b"]);
  expect(first.items[0]?.agentIds).toEqual([agent]);
});
test("rejects extra fields, malformed bearer, wrong cursor and denial", async () => {
  await expect(
    listChannels(work(), async () => response({ channels: [], verifier: "x" })),
  ).rejects.toThrow();
  await expect(
    rotateChannelCredential(work(), "alpha", async () => response({ id: "alpha", bearer: "bad" })),
  ).rejects.toThrow();
  await expect(
    pageChats(work(), "alpha", null, 100, async () =>
      response({ items: [{ id: "a", agentIds: [] }], nextAfter: "b" }),
    ),
  ).rejects.toThrow();
  await expect(
    listChannels(work(), async () => new Response("", { status: 403 })),
  ).rejects.toThrow();
  const redirected = response({ channels: [] });
  Object.defineProperty(redirected, "redirected", { value: true });
  await expect(listChannels(work(), async () => redirected)).rejects.toThrow();
});
