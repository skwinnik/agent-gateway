import { test, expect, vi } from "vite-plus/test";
import { gateway, proxy } from "../../gateway/test/fixture";
import { backoff, runtime, type Status } from "../src/runtime";

test.each(["run", "service"] as const)(
  "%s reconnects with saved settings and suspends rejected keys",
  async (mode) => {
    const g = await gateway();
    const p = await proxy(g);
    const credentials = g.store.redeem(g.store.issue(g.store.create("Test")));
    const settings = { ...credentials, url: p.url, headers: ["X-Access: private:token"] };
    const controller = new AbortController();
    const statuses: Status[] = [];
    const waits: number[] = [];
    let resume: (() => void) | undefined;
    const task = runtime(settings, mode, controller.signal, (status) => statuses.push(status), {
      ca: g.tls.cert,
      sleep: (ms) =>
        new Promise((resolve) => {
          waits.push(ms);
          resume = resolve;
        }),
    });
    const until = (state: string) => vi.waitFor(() => expect(statuses.at(-1)?.state).toBe(state));
    try {
      await until("online");
      p.reject(403);
      p.drop();
      await until("disconnected");
      resume!();
      await vi.waitFor(() => expect(waits).toHaveLength(2));
      expect(statuses.at(-1)?.error).toContain("403");
      p.reject(0);
      resume!();
      await until("online");
      g.store.revoke(credentials.daemonId);
      await until("disconnected");
      resume!();
      await until("action-required");
      expect(statuses.at(-1)?.error).toContain("replacement");
      expect(waits).toHaveLength(3);
      expect(waits[0]).toBeLessThan(1000);
      expect(waits[1]).toBeGreaterThanOrEqual(1000);
      expect(waits[2]).toBeLessThan(1000);
      expect(p.headers.map((h) => h["x-access"])).toEqual(Array(4).fill("private:token"));
      expect(
        statuses.every(
          (status) => status.mode === mode && status.daemonId === credentials.daemonId,
        ),
      ).toBe(true);
      expect(backoff(100)).toBeLessThanOrEqual(60000);
    } finally {
      controller.abort();
      resume?.();
      await task;
    }
  },
);
