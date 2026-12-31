// @vitest-environment happy-dom
import { expect, vi, test } from "vite-plus/test";
import { client } from "./client";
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
  const sources: EventTarget[] = [];
  class Source extends EventTarget {
    constructor() {
      super();
      sources.push(this);
    }
    close() {}
  }
  vi.stubGlobal("EventSource", Source);
  const id = crypto.randomUUID(),
    timestamp = new Date().toISOString();
  const data = {
    conversationId: id,
    turns: [],
    availability: "available",
    conversation: {
      conversationId: id,
      agentId: crypto.randomUUID(),
      agentName: "A",
      source: "web",
      title: null,
      status: "active",
      archivedAt: null,
      createdAt: timestamp,
      lastActivityAt: timestamp,
      preview: null,
      canSend: true,
      agentDeleted: false,
      agentAvailable: true,
      snapshot: {
        daemonId: crypto.randomUUID(),
        daemonName: "Host",
        runtimeId: "work",
        workspace: "/app",
        environmentRevision: 1,
      },
      messageCount: 0,
      messages: [],
      readOnlyReason: null,
    },
  };
  const receive = vi.fn(),
    failed = vi.fn();
  const close = client.watchConversation(id, receive, failed);
  function event(index: number, cursor: number, kind = "snapshot") {
    sources[index].dispatchEvent(
      new MessageEvent(kind, {
        data: JSON.stringify({
          ...data,
          cursor,
          ...(kind === "turn" && { turnId: crypto.randomUUID() }),
        }),
      }),
    );
  }
  try {
    event(0, 0);
    event(0, 1, "turn");
    event(0, 1, "turn");
    event(0, 3, "turn");
    expect(failed).toHaveBeenCalledOnce();
    window.dispatchEvent(new Event("focus"));
    event(0, 4);
    event(1, 5);
    expect(receive.mock.calls.map(([v]) => v.cursor)).toEqual([0, 1, 5]);
  } finally {
    close();
    vi.unstubAllGlobals();
  }
  event(1, 6);
  expect(receive).toHaveBeenCalledTimes(3);
});
