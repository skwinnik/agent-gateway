import { mkdtempSync, rmSync } from "node:fs";
import { userInfo } from "node:os";
import { onTestFinished } from "vite-plus/test";
import { account, storage } from "../src/local";

export function home() {
  const homedir = mkdtempSync("/tmp/host-");
  onTestFinished(() => rmSync(homedir, { recursive: true, force: true }));
  const host = account({ ...userInfo(), homedir });
  storage(host);
  return host;
}
