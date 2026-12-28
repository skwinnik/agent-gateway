import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

export interface PackageWorkspace {
  readonly context: string;
  readonly stateDir: string;
  finish(success: boolean): string | undefined;
}

export function packageWorkspace(args: readonly string[]): PackageWorkspace {
  if (args.length > 1 || (args.length === 1 && args[0] !== "--keep-context")) {
    throw new Error("Usage: verify-storage-package.mjs [--keep-context]");
  }
  const root = mkdtempSync(join(tmpdir(), "accepted-storage-package-"));
  const context = join(root, "context");
  const stateDir = join(root, "state");
  return {
    context,
    stateDir,
    finish(success: boolean): string | undefined {
      rmSync(stateDir, { recursive: true, force: true });
      if (success && args[0] === "--keep-context") return resolve(context);
      rmSync(root, { recursive: true, force: true });
      return undefined;
    },
  };
}
