import { readFileSync, statSync, mkdirSync, rmdirSync } from "node:fs";
import { expect, test, vi } from "vite-plus/test";
import { home } from "./home";
import { gateway, proxy } from "../../gateway/test/fixture";
import { preflight, readConfig } from "../src/local";
import { configure } from "../src/enroll";

test.each(["run", "setup"] as const)(
  "%s persists only private credentials and reuses or replaces local headers",
  async (mode) => {
    const host = home();
    const g = await gateway();
    const p = await proxy(g);
    const daemonId = g.store.create("Test");
    const token = g.store.issue(daemonId);
    const launch = (args: string[]) =>
      configure(
        host,
        preflight(host, mode, args, () => {}),
        new AbortController().signal,
        g.tls.cert,
      );
    const flags = (token: string) => ["--url", p.url, "--token", token];
    const headers = ["X-Test: secret"];
    const first = await launch([...flags(token), "--header", headers[0]]);
    expect(readConfig(host)).toEqual({ daemonId, key: first.key, url: p.url, headers });
    expect(statSync(host.dir).mode & 0o777).toBe(0o700);
    expect(statSync(host.config).mode & 0o777).toBe(0o600);
    const raw = readFileSync(host.config, "utf8");
    expect(raw).not.toContain(token);
    expect(await launch([])).toEqual(first);
    const wrong = g.store.issue(g.store.create("Other"));
    await expect(launch(flags(wrong))).rejects.toThrow("mismatch");
    await expect(launch([...flags(token), "--header", "X-Other: changed"])).rejects.toThrow(
      "Invalid",
    );
    expect(readFileSync(host.config, "utf8")).toBe(raw);
    expect(g.store.redeem(wrong).daemonId).not.toBe(daemonId);
    const next = await launch(flags(g.store.issue(daemonId)));
    expect(next.headers).toEqual(headers);
    expect(p.headers.at(-1)?.["x-test"]).toBe("secret");
    expect(next.key).not.toBe(first.key);
    await launch(["--header", "X-New: replacement"]);
    expect(readConfig(host)).toEqual({ ...next, headers: ["X-New: replacement"] });
  },
);

test.each(["lost", "write"])(
  "uncertain enrollment (%s) requires a fresh command and never replays",
  async (failure) => {
    const g = await gateway();
    const p = await proxy(g);
    const host = home();
    const id = g.store.create("Test");
    const redeem = g.store.redeem.bind(g.store);
    const spy = vi.spyOn(g.store, "redeem").mockImplementationOnce((token) => {
      const result = redeem(token);
      if (failure === "lost") p.drop();
      else mkdirSync(host.config);
      return result;
    });
    const launch = () =>
      configure(
        host,
        { url: p.url, headers: [], token: g.store.issue(id) },
        new AbortController().signal,
        g.tls.cert,
      );
    await expect(launch()).rejects.toThrow("fresh command");
    expect(spy).toHaveBeenCalledTimes(1);
    if (failure === "write") rmdirSync(host.config);
    expect(readConfig(host)).toBeUndefined();
    expect((await launch()).daemonId).toBe(id);
  },
);
