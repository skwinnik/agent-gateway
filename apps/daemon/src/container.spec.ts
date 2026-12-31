import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { userInfo } from "node:os";
import { test, expect } from "vite-plus/test";
import { worktree } from "@agent-gateway/development";
import { account, lock, storage } from "./local";
import { createCliContainer } from "./container";

test("the selected state and locks are independent of the OS home and other profiles", async ({
  onTestFinished,
}) => {
  const root = mkdtempSync("/tmp/dev-host-");
  const tree = worktree(root);
  const paths = [tree.daemon(), tree.daemon(crypto.randomUUID())];
  onTestFinished(() => {
    for (const path of [root, dirname(tree.admin), ...paths.map((p) => dirname(p.socket))])
      rmSync(path, { recursive: true, force: true });
  });
  const user = { ...userInfo(), homedir: root };
  const regular = account(user);
  expect(regular.dir).toBe(join(root, ".agent-gateway"));
  const hosts = paths.map((p) => account(user, process.platform, p));
  const container = createCliContainer(() => hosts[0]);
  expect(container.cradle.host).toBe(hosts[0]);
  await container.dispose();
  for (const host of hosts) {
    expect(host.home).toBe(root);
    storage(host);
    for (const file of [host.config, host.log, host.runtimes, host.runtimeChecks, host.entry])
      expect(file.startsWith(host.dir + "/")).toBe(true);
    for (const kind of ["command", "runtimes", "daemon"] as const) onTestFinished(lock(host, kind));
  }
  expect(() => lock(hosts[0], "daemon")).toThrow("already running");
  writeFileSync(hosts[0].config, "{}", { mode: 0o600 });
  expect(existsSync(hosts[1].config)).toBe(false);
  expect(existsSync(regular.dir)).toBe(false);
});
