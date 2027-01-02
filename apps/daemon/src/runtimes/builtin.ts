import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { RuntimeError, type Definition } from "@agent-gateway/protocol";
import { version } from "../../package.json";

export const piLaunch = { builtin: true, format: 1 } as const;
export type Launch = Definition | typeof piLaunch;

const source = import.meta.filename.endsWith(".ts");
const entry = source
  ? join(import.meta.dirname, "pi/index.ts")
  : join(import.meta.dirname, "runtimes/pi/index.mjs");
export function piArgs() {
  if (realpathSync(entry) !== entry) throw new RuntimeError("launch_failed");
  return source ? ["--import", import.meta.resolve("vite-plus/register"), entry] : [entry];
}

export function piCheckKey() {
  const hash = createHash("sha256").update("builtin:pi:" + version);
  for (const file of source
    ? [
        entry,
        join(import.meta.dirname, "pi/session.ts"),
        join(import.meta.dirname, "pi/provider.ts"),
        join(import.meta.dirname, "pi/tools.ts"),
        join(import.meta.dirname, "../sessions/descriptor.ts"),
        join(import.meta.dirname, "pi/channel.ts"),
      ]
    : [entry])
    hash.update(readFileSync(file));
  return hash.digest("hex");
}
