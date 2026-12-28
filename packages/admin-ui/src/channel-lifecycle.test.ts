// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vite-plus/test";
import { ChannelLifecycle, type ChannelView } from "./channel-lifecycle.ts";
const bearer = "A".repeat(42) + "E";
const reply = (value: unknown): Response =>
  new Response(JSON.stringify(value), { headers: { "content-type": "application/json" } });
const listed = { channels: [{ id: "alpha", enabled: true, hasCredential: true }] };
afterEach(() => {
  vi.restoreAllMocks();
});
test("rotation reveals once, then clears on hide, navigation and unmount", async () => {
  const views: ChannelView[] = [];
  const calls: string[] = [];
  const request: typeof fetch = async (path) => {
    calls.push(typeof path === "string" ? path : path instanceof URL ? path.href : path.url);
    return reply(
      path === "/api/admin/channels/credential/rotate" ? { id: "alpha", bearer } : listed,
    );
  };
  const lifecycle = new ChannelLifecycle((view) => views.push(view), request);
  try {
    lifecycle.start();
    await vi.waitFor(() => expect(views.at(-1)?.channels).toHaveLength(1));
    views.at(-1)?.rotate("alpha");
    await vi.waitFor(() => expect(views.at(-1)?.credential?.bearer).toBe(bearer));
    views.at(-1)?.clearCredential();
    expect(views.at(-1)?.credential).toBeNull();
    views.at(-1)?.rotate("alpha");
    await vi.waitFor(() => expect(views.at(-1)?.credential?.bearer).toBe(bearer));
    window.dispatchEvent(new Event("pagehide"));
    expect(views.at(-1)?.credential).toBeNull();
    expect(views.at(-1)?.channels).toBeNull();
    window.dispatchEvent(new Event("pageshow"));
    await vi.waitFor(() => expect(views.at(-1)?.channels).toHaveLength(1));
    views.at(-1)?.rotate("alpha");
    await vi.waitFor(() => expect(views.at(-1)?.credential?.bearer).toBe(bearer));
    window.dispatchEvent(new Event("popstate"));
    expect(views.at(-1)?.credential).toBeNull();
    lifecycle.stop();
    expect(views.at(-1)?.credential).toBeNull();
    expect(calls.filter((path) => path === "/api/admin/channels/credential/rotate")).toHaveLength(
      3,
    );
  } finally {
    lifecycle.stop();
  }
});
test("late rotation result cannot restore bearer after supersession or denial", async () => {
  let finish: (value: Response) => void = () => undefined;
  const pending = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  let reads = 0;
  const request = vi.fn<typeof fetch>(async (path) => {
    if (path === "/api/admin/channels/credential/rotate") return pending;
    reads++;
    return reads === 1 ? reply(listed) : new Response("", { status: 403 });
  });
  const views: ChannelView[] = [];
  const lifecycle = new ChannelLifecycle((view) => views.push(view), request);
  try {
    lifecycle.start();
    await vi.waitFor(() => expect(views.at(-1)?.channels).toHaveLength(1));
    views.at(-1)?.rotate("alpha");
    views.at(-1)?.refresh();
    await vi.waitFor(() => expect(views.at(-1)?.message).toContain("unavailable"));
    finish(reply({ id: "alpha", bearer }));
    await Promise.resolve();
    expect(views.at(-1)?.credential).toBeNull();
    expect(views.at(-1)?.channels).toBeNull();
  } finally {
    lifecycle.stop();
  }
});
test("short chat page exposes Load more cursor until final page", async () => {
  const views: ChannelView[] = [];
  const bodies: unknown[] = [];
  const request: typeof fetch = async (path, init) => {
    if (path === "/api/admin/channels") return reply(listed);
    if (path === "/api/admin/chats/page") {
      if (typeof init?.body !== "string") throw new Error("Missing body");
      const body: unknown = JSON.parse(init.body);
      bodies.push(body);
      if (body && typeof body === "object" && "after" in body && body.after === null)
        return reply({ items: [{ id: "a", agentIds: [] }], nextAfter: "a" });
      return reply({ items: [{ id: "b", agentIds: [] }], nextAfter: null });
    }
    throw new Error("Unexpected request");
  };
  const lifecycle = new ChannelLifecycle((view) => views.push(view), request);
  try {
    lifecycle.start();
    await vi.waitFor(() => expect(views.at(-1)?.channels).toHaveLength(1));
    views.at(-1)?.select("alpha");
    await vi.waitFor(() => expect(views.at(-1)?.nextAfter).toBe("a"));
    views.at(-1)?.more();
    await vi.waitFor(() => expect(views.at(-1)?.chats.map((chat) => chat.id)).toEqual(["a", "b"]));
    expect(views.at(-1)?.nextAfter).toBeNull();
    expect(bodies).toEqual([
      { channelId: "alpha", after: null, limit: 100 },
      { channelId: "alpha", after: "a", limit: 100 },
    ]);
  } finally {
    lifecycle.stop();
  }
});
test("client deadline abort settles the current panel as neutral and nonbusy", async () => {
  vi.useFakeTimers();
  let now = 0;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
  let reads = 0;
  const views: ChannelView[] = [];
  const request: typeof fetch = async () => {
    reads++;
    if (reads === 1) return reply(listed);
    now = 4999.5;
    return await new Promise<Response>(() => undefined);
  };
  const lifecycle = new ChannelLifecycle((view) => views.push(view), request);
  try {
    lifecycle.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(views.at(-1)?.channels).toHaveLength(1);
    views.at(-1)?.refresh();
    expect(views.at(-1)?.busy).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(views.at(-1)?.channels).toBeNull();
    expect(views.at(-1)?.busy).toBe(false);
    expect(views.at(-1)?.message).toContain("unavailable");
  } finally {
    lifecycle.stop();
    clock.mockRestore();
    vi.useRealTimers();
  }
});
