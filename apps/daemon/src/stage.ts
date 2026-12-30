import { copyFileSync, mkdirSync, renameSync, chmodSync, rmSync, constants } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

export function stage(dir: string, source: string) {
  const bin = join(dir, "bin");
  mkdirSync(bin, { recursive: true, mode: 0o700 });
  const temp = join(bin, randomUUID());
  const entry = join(bin, "daemon.mjs");
  try {
    copyFileSync(source, temp, constants.COPYFILE_EXCL);
    chmodSync(temp, 0o700);
    renameSync(temp, entry);
  } finally {
    rmSync(temp, { force: true });
  }
  return entry;
}
