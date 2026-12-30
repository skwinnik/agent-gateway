import { accessSync, constants, statSync, realpathSync } from "node:fs";
import { dirname, join, isAbsolute, normalize } from "node:path";
import { RuntimeError, type Definition } from "@agent-gateway/protocol";
import type { Host } from "../local";
import { fingerprint } from "./store";

export function searchPath(host: Host, path = process.env.PATH ?? "") {
  const dirs = [
    ...path.split(":"),
    join(host.home, ".local/bin"),
    dirname(process.execPath),
    ...(host.platform === "darwin" ? ["/opt/homebrew/bin"] : []),
    "/usr/local/bin",
    "/usr/bin",
    "/bin",
    "/usr/sbin",
    "/sbin",
  ];
  return [
    ...new Set(
      dirs
        .filter(isAbsolute)
        .map(normalize)
        .filter((p) => !/(?:^|\/)(?:node_modules\/\.bin|_npx)(?:\/|$)|[\p{Cc}\p{Cf}]/u.test(p)),
    ),
  ];
}
export function executable(name: string, dirs: string[]) {
  const paths = isAbsolute(name) ? [name] : dirs.map((dir) => join(dir, name));
  for (const path of paths) {
    try {
      if (!statSync(path).isFile()) continue;
      accessSync(path, constants.X_OK);
      return path;
    } catch {
      continue;
    }
  }
}
export function resolveCommand(launch: Definition, dirs: string[]) {
  const command = executable(launch.command, dirs);
  if (!command) throw new RuntimeError("launch_failed");
  return { ...launch, command };
}
const recipes = [
  { id: "hermes-acp" },
  { id: "opencode", args: ["acp"] },
  { id: "codex-acp", base: "codex", registryId: "codex-acp" },
  { id: "claude-agent-acp", base: "claude", registryId: "claude-acp" },
];
export function discover(dirs: string[]) {
  const candidates = [];
  const hints = [];
  const seen = new Set<string>();
  for (const { id, args = [], base, registryId } of recipes) {
    const command = executable(id, dirs);
    if (!command) {
      if (base && registryId && executable(base, dirs)) hints.push({ base, registryId });
      continue;
    }
    const real = realpathSync(command);
    if (seen.has(real)) continue;
    seen.add(real);
    const choice = { id, command, args };
    candidates.push({ ...choice, fingerprint: fingerprint(JSON.stringify({ ...choice, real })) });
  }
  return { candidates, hints };
}
