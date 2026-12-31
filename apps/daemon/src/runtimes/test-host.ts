import { mkdtempSync, rmSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { userInfo } from "node:os";
import { onTestFinished } from "vite-plus/test";
import { account } from "../local";

export function testHost(isolated = false) {
  const homedir = mkdtempSync("/tmp/ag-");
  onTestFinished(() => rmSync(homedir, { recursive: true, force: true }));
  const dir = join(homedir, "isolated");
  const host = account(
    { ...userInfo(), homedir },
    process.platform,
    isolated
      ? { dir, socket: join(dir, "status.sock"), runtimeSocket: join(dir, "runtimes.sock") }
      : undefined,
  );
  mkdirSync(host.dir, { mode: 0o700 });
  return host;
}
