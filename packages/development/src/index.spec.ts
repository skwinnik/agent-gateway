import { chmodSync, mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, onTestFinished, test } from "vite-plus/test";
import { privateDatabases, worktree } from "./index";

function fixture() {
  const root = mkdtempSync("/tmp/dev-paths-");
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test("long worktrees with the same basename and different profiles have distinct short sockets", () => {
  const root = fixture();
  const sockets = new Set<string>();
  for (const parent of ["a", "b"]) {
    const path = join(root, parent.repeat(120), "checkout");
    mkdirSync(path, { recursive: true });
    const tree = worktree(path);
    expect(worktree(join(path, "..", "checkout")).admin).toBe(tree.admin);
    const main = tree.daemon();
    const manual = tree.daemon(crypto.randomUUID());
    for (const socket of [
      tree.admin,
      main.socket,
      main.runtimeSocket,
      manual.socket,
      manual.runtimeSocket,
    ]) {
      expect(Buffer.byteLength(socket)).toBeLessThan(104);
      expect(statSync(dirname(socket)).mode & 0o777).toBe(0o700);
      sockets.add(socket);
    }
    for (const dir of new Set([...sockets].map(dirname)))
      rmSync(dir, { recursive: true, force: true });
  }
  expect(sockets.size).toBe(10);
});

test("development paths reject unsafe directories and invalid profile names", () => {
  const root = fixture();
  const tree = worktree(root);
  expect(() => tree.daemon("../escape")).toThrow();
  symlinkSync(root, join(root, ".dev", "manual"));
  expect(() => tree.daemon(crypto.randomUUID())).toThrow("private");
  symlinkSync(join(root, "missing"), join(tree.gateway, "gateway.db"));
  expect(() => privateDatabases(tree.gateway, ["gateway.db"])).toThrow("private");
  chmodSync(tree.gateway, 0o755);
  expect(() => worktree(root)).toThrow("private");
  rmSync(dirname(tree.admin), { recursive: true });
});
