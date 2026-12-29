import { afterEach, expect, test, vi } from "vite-plus/test";
import { createHostLifecycle } from "./tunnel-supervisor.ts";
import type { AttemptEvents, TunnelFailure } from "./tunnel-types.ts";

afterEach(() => vi.useRealTimers());
function fixture(random = 0) {
  vi.useFakeTimers();
  const records: string[] = [];
  const pending: {
    events: AttemptEvents;
    finish: (failure: TunnelFailure) => void;
    signal: AbortSignal;
  }[] = [];
  const close = vi.fn(async () => {});
  const start = vi.fn(() => ({ close, terminate: vi.fn() }));
  const host = createHostLifecycle({
    report: (record) => records.push(record),
    random: () => random,
    execution: { start },
    attempt: (signal, events) =>
      new Promise((resolve) => {
        pending.push({ signal, events, finish: resolve });
        signal.addEventListener("abort", () => resolve({ reason: "network", retry: true }), {
          once: true,
        });
      }),
  });
  return { host, records, pending, start, close };
}

test("one attempt, jittered exponential cap, owned execution survives retries and pauses", async () => {
  const f = fixture();
  for (let i = 0; i < 8; i++) {
    const current = f.pending[i];
    current.events.failed({ retry: true, reason: "overload" });
    current.finish({ retry: true, reason: "overload" });
    await vi.advanceTimersByTimeAsync(0);
    const delay = Math.min(30_000, 1000 * 2 ** i) / 2;
    expect(f.records.at(-1)).toContain(`delay-ms=${delay}`);
    await vi.advanceTimersByTimeAsync(delay - 1);
    expect(f.pending).toHaveLength(i + 1);
    await vi.advanceTimersByTimeAsync(1);
  }
  f.pending[8].events.failed({ retry: false, reason: "superseded" });
  f.pending[8].finish({ retry: false, reason: "superseded" });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(f.pending).toHaveLength(9);
  expect(f.records.at(-1)).toContain("explicit restart");
  expect(f.start).toHaveBeenCalledTimes(1);
  expect(f.close).not.toHaveBeenCalled();
  await Promise.all([f.host.stop(), f.host.stop()]);
  expect(f.close).toHaveBeenCalledTimes(1);
  expect(f.records.slice(-2)).toEqual(["tunnel stopping", "tunnel stopped"]);
  expect(vi.getTimerCount()).toBe(0);
});

test("the close handshake does not count towards the stable ready interval", async () => {
  const f = fixture(1);
  f.pending[0].finish({ retry: true, reason: "network" });
  await vi.advanceTimersByTimeAsync(1000);
  f.pending[1].events.phase("ready");
  await vi.advanceTimersByTimeAsync(59_000);
  f.pending[1].events.phase("closing");
  await vi.advanceTimersByTimeAsync(2000);
  expect(f.records.at(-1)).toBe("tunnel closing");
  expect(f.pending).toHaveLength(2);
  f.pending[1].finish({ retry: true, reason: "network" });
  await vi.advanceTimersByTimeAsync(0);
  expect(f.records.at(-1)).toContain("delay-ms=2000");
  await f.host.stop();
  expect(vi.getTimerCount()).toBe(0);
});

test("60 seconds ready resets retry, stale phase callbacks cannot revive a stopped lifecycle", async () => {
  const f = fixture(1);
  f.pending[0].finish({ retry: true, reason: "network" });
  await vi.advanceTimersByTimeAsync(1000);
  f.pending[1].events.phase("initializing");
  f.pending[1].events.phase("ready");
  await vi.advanceTimersByTimeAsync(60_000);
  f.pending[1].finish({ retry: true, reason: "network" });
  await vi.advanceTimersByTimeAsync(0);
  expect(f.records.at(-1)).toContain("delay-ms=1000");
  await f.host.stop();
  f.pending[1].events.phase("ready");
  await vi.advanceTimersByTimeAsync(100_000);
  expect(f.records.at(-1)).toBe("tunnel stopped");
  expect(f.pending).toHaveLength(2);
});

test("shutdown bounds an unresponsive execution owner and invokes force cleanup once", async () => {
  vi.useFakeTimers();
  const terminate = vi.fn();
  const close = vi.fn(() => new Promise<void>(() => {}));
  const host = createHostLifecycle({
    report() {},
    attempt: async () => ({ retry: false, reason: "authentication" }),
    execution: { start: () => ({ close, terminate }) },
  });
  const stopped = host.stop();
  await vi.advanceTimersByTimeAsync(2000);
  await stopped;
  await host.stop();
  expect(close).toHaveBeenCalledTimes(1);
  expect(terminate).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

test("one lifecycle source and execution owner survive retries and clean up together", async () => {
  vi.useFakeTimers();
  const started = vi.fn();
  const closed = vi.fn();
  const sources: unknown[] = [];
  let owner: import("./host-observation.ts").HostObservation | undefined;
  const host = createHostLifecycle({
    report() {},
    random: () => 1,
    execution: {
      start(source) {
        started();
        owner = source;
        source.setRoot({ agents: [] });
        return {
          async close() {
            closed();
          },
          terminate() {},
        };
      },
    },
    async attempt(_signal, _events, source) {
      sources.push(source);
      return sources.length < 2
        ? { retry: true, reason: "network" }
        : { retry: false, reason: "superseded" };
    },
  });
  await vi.advanceTimersByTimeAsync(1000);
  expect(sources).toHaveLength(2);
  expect(sources[0]).toBe(sources[1]);
  expect(started).toHaveBeenCalledOnce();
  expect(owner?.sequence()).toBe(1);
  await host.stop();
  expect(closed).toHaveBeenCalledOnce();
  expect(() => owner?.snapshot("ahp-root://")).toThrow();
  expect(vi.getTimerCount()).toBe(0);
});
