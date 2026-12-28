// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vite-plus/test";
import { RegistryLifecycle, type RegistryView } from "./registry-lifecycle.ts";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("an internally aborted stalled registry request reaches a neutral state", async () => {
  vi.useFakeTimers();
  const views: RegistryView[] = [];
  const NativeAbortController = AbortController;
  const abortControllers: Array<() => void> = [];
  vi.stubGlobal(
    "AbortController",
    class extends NativeAbortController {
      constructor() {
        super();
        abortControllers.push(() => this.abort());
      }
    },
  );
  const request = vi.fn<typeof fetch>(async () => await new Promise<Response>(() => undefined));
  const lifecycle = new RegistryLifecycle((view) => views.push(view), request);
  try {
    lifecycle.start();
    expect(views.at(-1)?.busy).toBe(true);
    // The client deadline can abort before the lifecycle's own timer callback.
    setTimeout(() => abortControllers.at(-1)?.(), 1);
    await vi.advanceTimersByTimeAsync(1);
    expect(views.at(-1)?.message).toBe("Registry unavailable. Refresh to try again.");
    expect(views.at(-1)?.busy).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    lifecycle.stop();
  }
});
