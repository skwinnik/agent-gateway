// @vitest-environment happy-dom
import { expect, vi, test } from "vite-plus/test";
import { client } from "./client";
import { chatFixture } from "./catalog/chat";
import { openapi, worktreeOpenapi } from "./openapi";

test("the proxied gateway schema selects the foreground-only dashboard", async () => {
  const signal = new AbortController().signal;
  const response = vi.spyOn(globalThis, "fetch");
  try {
    for (const [doc, expected] of [
      [worktreeOpenapi(), true],
      [openapi, false],
    ] as const) {
      response.mockResolvedValueOnce(Response.json(doc));
      await expect(client.worktreeGateway(signal)).resolves.toBe(expected);
      expect(response).toHaveBeenLastCalledWith("/api/v1/openapi.json", { signal });
    }
  } finally {
    response.mockRestore();
  }
});

test("the thread stream recovers gaps and focus changes, fencing obsolete callbacks", () => {
  const sources: Source[] = [];
  class Source extends EventTarget {
    constructor(public url: string) {
      super();
      sources.push(this);
    }
    close() {}
  }
  vi.stubGlobal("EventSource", Source);
  vi.useFakeTimers();
  const data = chatFixture("running");
  const id = data.conversationId;
  const url = "/api/v1/conversations/" + id + "/events?include=mcp";
  const turn = data.turns[0];
  const mcp = { server: "Team Tasks", remoteTool: "read.item" };
  turn.tools = [
    { toolCallId: "gateway-mcp:one", title: "MCP", position: 1, status: "pending", mcp },
    { toolCallId: "gateway-mcp:two", title: "MCP", position: 1, status: "completed" },
  ];
  const receive = vi.fn(),
    failed = vi.fn();
  const close = client.watchConversation(id, receive, failed);
  function event(index: number, cursor: number, kind = "snapshot") {
    sources[index].dispatchEvent(
      new MessageEvent(kind, {
        data: JSON.stringify({
          ...data,
          cursor,
          ...(kind === "turn" && { turnId: turn.turnId }),
        }),
      }),
    );
  }
  try {
    event(0, 0);
    expect(receive.mock.calls[0][0].turns[0].tools).toEqual(turn.tools);
    turn.tools[0].status = "completed";
    event(0, 1, "turn");
    expect(receive.mock.calls[1][0].turns[0].tools).toEqual(turn.tools);
    event(0, 1, "turn");
    event(0, 3, "turn");
    expect(failed).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(1000);
    event(1, 4);
    expect(receive.mock.calls[2][0].turns[0].tools).toEqual(turn.tools);
    window.dispatchEvent(new Event("focus"));
    event(1, 5);
    event(2, 6);
    expect(sources.map((source) => source.url)).toEqual([url, url, url]);
    expect(receive.mock.calls.map(([v]) => v.cursor)).toEqual([0, 1, 4, 6]);
  } finally {
    close();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
  event(2, 7);
  expect(receive).toHaveBeenCalledTimes(4);
});
test("Debug reconnects fresh on loss and ignores late messages without retrying an unavailable chat", () => {
  const sources: Source[] = [];
  class Source extends EventTarget {
    constructor(public url: string) {
      super();
      sources.push(this);
    }
    close = vi.fn();
    send(sequence: number, status = "live") {
      this.dispatchEvent(
        new MessageEvent("status", {
          data: JSON.stringify({
            sequence,
            status,
            conversationId: id,
            type: "status",
            ...(status === "unavailable" && { reason: "binding_closed" }),
          }),
        }),
      );
    }
  }
  vi.stubGlobal("EventSource", Source);
  vi.useFakeTimers();
  const id = crypto.randomUUID(),
    receive = vi.fn(),
    lost = vi.fn();
  try {
    const stop = client.watchDebug(id, receive, lost);
    sources[0].send(1);
    sources[0].send(3);
    expect(lost).toHaveBeenCalledOnce();
    expect(sources[0].close).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(2000);
    expect(sources.map((s) => s.url)).toEqual(
      Array(2).fill("/api/v1/conversations/" + id + "/debug"),
    );
    sources[0].send(2);
    sources[1].send(1, "unavailable");
    expect(receive).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(3000);
    expect(sources).toHaveLength(2);
    stop();
    const cancel = client.watchDebug(id, receive, lost);
    cancel();
    sources[2].send(1);
    expect(receive).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
