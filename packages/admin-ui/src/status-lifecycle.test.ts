// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vite-plus/test";
import type { StatusView } from "./protected-page.tsx";
import { StatusLifecycle } from "./status-lifecycle.ts";

afterEach(() => vi.useRealTimers());

test("hidden entry waits; page restoration loads once and exit aborts work", () => {
  let hidden = true;
  const visibility = vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
  const signals: AbortSignal[] = [];
  const request: typeof fetch = async (_input, init) => {
    if (init?.signal instanceof AbortSignal) signals.push(init.signal);
    return await new Promise<Response>(() => undefined);
  };
  const views: StatusView[] = [];
  const lifecycle = new StatusLifecycle((view) => views.push(view), request);
  try {
    lifecycle.start();
    expect(signals).toHaveLength(0);
    hidden = false;
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("pageshow"));
    expect(signals).toHaveLength(1);
    expect(views.at(-1)?.busy).toBe(true);
    window.dispatchEvent(new Event("pagehide"));
    expect(signals[0]?.aborted).toBe(true);
    expect(views.at(-1)?.revision).toBe("");
    window.dispatchEvent(new Event("pageshow"));
    expect(signals).toHaveLength(2);
    lifecycle.stop();
    expect(signals[1]?.aborted).toBe(true);
    window.dispatchEvent(new Event("pageshow"));
    expect(signals).toHaveLength(2);
  } finally {
    lifecycle.stop();
    visibility.mockRestore();
  }
});

test("one deadline includes stalled headers and never retries", () => {
  vi.useFakeTimers();
  const request = vi.fn<typeof fetch>(async () => await new Promise<Response>(() => undefined));
  const views: StatusView[] = [];
  const lifecycle = new StatusLifecycle((view) => views.push(view), request);
  try {
    lifecycle.start();
    expect(request).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(4999);
    expect(views.at(-1)?.message).toBe("Checking status…");
    vi.advanceTimersByTime(1);
    expect(views.at(-1)?.message).toBe("Status unavailable. Refresh to try again.");
    expect(views.at(-1)?.busy).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(60000);
    expect(request).toHaveBeenCalledTimes(1);
  } finally {
    lifecycle.stop();
  }
});

test("one deadline also covers a stalled body and does not await cancellation", async () => {
  vi.useFakeTimers();
  const cancelled = vi.spyOn(ReadableStreamDefaultReader.prototype, "cancel");
  const body = new ReadableStream<Uint8Array>({
    cancel() {
      return new Promise<void>(() => undefined);
    },
  });
  const request = vi.fn<typeof fetch>(
    async () =>
      new Response(body, {
        headers: { "content-type": "application/json" },
      }),
  );
  const views: StatusView[] = [];
  const lifecycle = new StatusLifecycle((view) => views.push(view), request);
  try {
    lifecycle.start();
    await Promise.resolve();
    vi.advanceTimersByTime(5000);
    expect(views.at(-1)?.message).toBe("Status unavailable. Refresh to try again.");
    expect(views.at(-1)?.busy).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    expect(request).toHaveBeenCalledTimes(1);
    expect(cancelled).toHaveBeenCalled();
  } finally {
    lifecycle.stop();
    cancelled.mockRestore();
  }
});

test("late headers from superseded work cannot replace a newer denial", async () => {
  let resolveFirst: (response: Response) => void = () => undefined;
  const first = new Promise<Response>((resolve) => {
    resolveFirst = resolve;
  });
  const request = vi
    .fn<typeof fetch>()
    .mockImplementationOnce(async () => first)
    .mockImplementationOnce(async () => new Response("denied", { status: 403 }));
  const views: StatusView[] = [];
  const lifecycle = new StatusLifecycle((view) => views.push(view), request);
  try {
    lifecycle.start();
    views.at(-1)?.refresh();
    await vi.waitFor(() =>
      expect(views.at(-1)?.message).toBe("Status unavailable. Refresh to try again."),
    );
    resolveFirst(
      new Response(JSON.stringify({ revision: "a".repeat(40), storageMode: "diskless" }), {
        headers: { "content-type": "application/json" },
      }),
    );
    await Promise.resolve();
    expect(views.at(-1)?.revision).toBe("");
    expect(request).toHaveBeenCalledTimes(2);
  } finally {
    lifecycle.stop();
  }
});
