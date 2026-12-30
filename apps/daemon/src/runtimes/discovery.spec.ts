import { mkdirSync, writeFileSync, symlinkSync, unlinkSync, existsSync } from "node:fs";
import { join } from "node:path";
import { test, expect, vi } from "vite-plus/test";
import { discover, searchPath, resolveCommand } from "./discovery";
import { testHost } from "./test-host";

test("offline scans use account paths, distinguish adapters, deduplicate and rescan", () => {
  const host = testHost();
  const path = join(host.home, ".local/bin");
  mkdirSync(path, { recursive: true });
  const dirs = searchPath(
    { ...host, platform: "darwin" },
    ".:relative:/tmp/_npx/x:/tmp/node_modules/.bin",
  );
  expect(dirs).toContain("/opt/homebrew/bin");
  expect(dirs).toContain(path);
  expect(
    dirs.every(
      (dir) => dir.startsWith("/") && !dir.startsWith("/tmp/_") && !dir.includes("node_modules"),
    ),
  ).toBe(true);
  const network = vi.spyOn(globalThis, "fetch");
  const create = (name: string) =>
    writeFileSync(join(path, name), "#!/bin/sh\ntouch " + path + "/ran", { mode: 0o700 });
  ["hermes-acp", "opencode", "claude", "codex"].forEach(create);
  const scan = discover([path, path]);
  expect(scan.candidates.map((c) => [c.id, c.args])).toEqual([
    ["hermes-acp", []],
    ["opencode", ["acp"]],
  ]);
  expect(scan.hints.map((h) => h.registryId)).toEqual(["codex-acp", "claude-acp"]);
  create("codex-acp");
  create("claude-agent-acp");
  expect(discover([path]).candidates).toHaveLength(4);
  unlinkSync(join(path, "opencode"));
  symlinkSync(join(path, "hermes-acp"), join(path, "opencode"));
  expect(discover([path]).candidates).toHaveLength(3);
  const settings = { args: ["a b", "$(echo)"], env: { PROFILE: "a b" } };
  expect(resolveCommand({ command: "codex", ...settings }, [path])).toEqual({
    command: join(path, "codex"),
    ...settings,
  });
  expect(network).not.toHaveBeenCalled();
  network.mockRestore();
  expect(existsSync(join(path, "ran"))).toBe(false);
});
