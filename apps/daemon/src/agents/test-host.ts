import { mkdtempSync, rmSync, mkdirSync } from "node:fs";
import { userInfo } from "node:os";
import { onTestFinished } from "vite-plus/test";
import { account } from "../local";

export function testHost() {
  const homedir = mkdtempSync("/tmp/ag-");
  onTestFinished(() => rmSync(homedir, { recursive: true, force: true }));
  const host = account({ ...userInfo(), homedir });
  mkdirSync(host.dir, { mode: 0o700 });
  return host;
}
