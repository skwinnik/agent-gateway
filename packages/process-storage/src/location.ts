import { fileURLToPath } from "node:url";
import {
  constants,
  lstatSync,
  mkdirSync,
  openSync,
  closeSync,
  fsyncSync,
  readFileSync,
  mkdtempSync,
  rmSync,
  statfsSync,
} from "node:fs";
import type { BigIntStats } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, isAbsolute, normalize } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { openDatabase } from "./sqlite.ts";
import { maxDatabaseBytes, validate } from "./schema.ts";
import type { FileIdentity, Inventory, StorageRole, StorageMetadata } from "./types.ts";

const suffixes = ["", "-wal", "-shm", "-journal"];
// SQLite's Unix VFS supports 512-byte paths. Reserve the terminating byte
// and the longest generated scratch/sidecar path before any filesystem mutation.
const inspectionTail = "/.storage-inspect-XXXXXX/state.sqlite-journal";
function effectiveUid(): bigint {
  if (!process.geteuid) throw new Error("Effective owner unavailable");
  return BigInt(process.geteuid());
}
function stat(path: string): BigIntStats | null {
  try {
    return lstatSync(path, { bigint: true });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
    throw error;
  }
}
function owner(s: BigIntStats): boolean {
  return s.uid === effectiveUid();
}
// Private pure validators: callers supply the effective owner alongside lstat.
export function protectDirectory(s: BigIntStats, expectedOwner: bigint): void {
  if (!s.isDirectory() || s.uid !== expectedOwner || (s.mode & 0o7777n) !== 0o700n)
    throw new Error("Unprotected storage directory");
}
export function protectFile(s: BigIntStats, expectedOwner: bigint): void {
  if (!s.isFile() || s.uid !== expectedOwner || (s.mode & 0o7777n) !== 0o600n || s.nlink !== 1n)
    throw new Error("Unprotected storage file");
}
export function location(stateDir: string, create = false): string {
  if (
    typeof stateDir !== "string" ||
    !isAbsolute(stateDir) ||
    normalize(stateDir) !== stateDir ||
    stateDir === "/" ||
    stateDir.endsWith("/") ||
    stateDir.includes("\0") ||
    stateDir.split("/").some((c) => c === "." || c === "..")
  )
    throw new Error("Storage requires a canonical absolute directory");
  if (Buffer.byteLength(stateDir + inspectionTail, "utf8") > 511)
    throw new Error("Storage path byte limit");
  const parts = stateDir.split("/").filter(Boolean);
  let current = "/";
  for (let i = 0; i < parts.length; i++) {
    current = join(current, parts[i]);
    let s = stat(current);
    if (!s && i === parts.length - 1 && create) {
      try {
        mkdirSync(current, { mode: 0o700 });
      } catch (error) {
        if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
      }
      s = stat(current);
    }
    if (!s) throw new Error("Storage missing");
    if (!s.isDirectory() || s.isSymbolicLink()) throw new Error("Unsafe storage directory");
    const mode = Number(s.mode & 0o7777n);
    if (i === parts.length - 1) {
      protectDirectory(s, effectiveUid());
    } else {
      // A root-owned sticky ancestor protects owned child entries from other users.
      const sticky = s.uid === 0n && (mode & 0o1000) !== 0;
      if ((!owner(s) && s.uid !== 0n) || ((mode & 0o022) !== 0 && !sticky))
        throw new Error("Unsafe ancestor replacement access");
    }
  }
  return join(stateDir, "state.sqlite");
}
export function inventory(file: string): Inventory {
  return suffixes.map((suffix) => {
    const s = stat(file + suffix);
    if (!s) return null;
    protectFile(s, effectiveUid());
    return {
      dev: s.dev,
      ino: s.ino,
      size: s.size,
      blocks: s.blocks,
      mtime: s.mtimeNs,
      ctime: s.ctimeNs,
    };
  });
}
export function same(a: unknown, b: unknown): boolean {
  return (
    JSON.stringify(a, (_, v) => (typeof v === "bigint" ? String(v) : v)) ===
    JSON.stringify(b, (_, v) => (typeof v === "bigint" ? String(v) : v))
  );
}
export function identity(a: FileIdentity | null, b: FileIdentity | null): boolean {
  return !!a && !!b && a.dev === b.dev && a.ino === b.ino;
}
function device(dev: bigint): [bigint, bigint] {
  return [
    ((dev >> 8n) & 0xfffn) | ((dev >> 32n) & 0xfffff000n),
    (dev & 0xffn) | ((dev >> 12n) & 0xffffff00n),
  ];
}
export function unlocked(files: Inventory): void {
  if (process.platform !== "linux") throw new Error("Quiescent inspection requires Linux locks");
  const locks = readFileSync("/proc/locks", "utf8");
  for (const line of locks.split("\n")) {
    if (!line) continue;
    const match = /\s([0-9a-f]+):([0-9a-f]+):(\d+)\s/i.exec(line);
    if (!match) throw new Error("Unrecognized lock inventory");
    for (const file of files.filter((entry): entry is FileIdentity => entry !== null)) {
      const [major, minor] = device(file.dev);
      if (
        major === BigInt("0x" + match[1]) &&
        minor === BigInt("0x" + match[2]) &&
        file.ino === BigInt(match[3])
      )
        throw new Error("Storage busy: quiescence required");
    }
  }
}
export function checkCapacity(stateDir: string, files: Inventory): void {
  const capacity = statfsSync(stateDir, { bigint: true });
  if (capacity.bsize <= 0n || capacity.bavail < 0n)
    throw new Error("Storage inspection capacity unavailable");
  const rounded = (bytes: bigint): bigint =>
    ((bytes + capacity.bsize - 1n) / capacity.bsize) * capacity.bsize;
  const copyBytes = rounded(files[0]?.size ?? 0n) + rounded(files[1]?.size ?? 0n);
  // Leave three times the copy size plus 64 MiB for rebuilt SHM, filesystem
  // overhead and working data. bavail excludes space reserved from this user.
  // This is a point-in-time check, not a reservation against other users.
  if (capacity.bavail * capacity.bsize < copyBytes * 4n + 64n * 1024n * 1024n)
    throw new Error("Insufficient storage inspection capacity");
}
export function preflight(
  stateDir: string,
  role: StorageRole,
): { metadata: StorageMetadata; files: Inventory } {
  const file = location(stateDir);
  const before = inventory(file);
  if (!before[0])
    throw new Error(before.some(Boolean) ? "Orphan storage sidecars" : "Storage missing");
  if (before[0].size > BigInt(maxDatabaseBytes)) throw new Error("Storage database size limit");
  if (before[3]) throw new Error("Rollback journal requires inspection");
  // Check before opening any original descriptor: closing one could release this
  // process's POSIX locks. Cooperative users share this host and lock namespace.
  unlocked(before);
  // Local uncompressed filesystems must report physical allocation in 512-byte
  // st_blocks units. SQLite writes WAL sequentially; allow allocation rounding
  // but reject holes/compression that would amplify scratch allocation >2x.
  const wal = before[1];
  if (wal && (wal.blocks < 0n || wal.size > wal.blocks * 1024n + 65536n))
    throw new Error("Anomalously sparse storage WAL");
  checkCapacity(stateDir, before);
  const scratch = mkdtempSync(join(stateDir, ".storage-inspect-"));
  const childEntry = fileURLToPath(
    import.meta.url.endsWith(".ts") ? new URL("./copy-entry.ts", import.meta.url) : import.meta.url,
  );
  let db: DatabaseSync | undefined;
  try {
    // A separate descriptor-owning process cannot release a parent thread's
    // SQLite POSIX locks, even if a cooperative worker acquires one mid-copy.
    const copied = spawnSync(process.execPath, [childEntry], {
      env: { AGENT_GATEWAY_COPY_CHILD: "1" },
      input: JSON.stringify({ stateDir, scratch, files: before.slice(0, 2) }, (_, value) =>
        typeof value === "bigint" ? String(value) : value,
      ),
      encoding: "utf8",
      maxBuffer: 4096,
      timeout: 5000,
      killSignal: "SIGKILL",
    });
    if (copied.error || copied.status !== 0) throw new Error("Bounded storage inspection failed");
    const after = inventory(file);
    unlocked(after);
    if (!same(before, after)) throw new Error("Storage changed during inspection");
    db = openDatabase(join(scratch, "state.sqlite"), { readOnly: true, timeout: 0 });
    const metadata = validate(db, role);
    const final = inventory(file);
    unlocked(final);
    if (!same(before, final)) throw new Error("Storage changed during inspection");
    return { metadata, files: final };
  } finally {
    try {
      db?.close();
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  }
}
export function flush(path: string): void {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  syncAndClose(fd);
}
export function syncAndClose(fd: number): void {
  try {
    fsyncSync(fd);
  } catch (error) {
    try {
      closeSync(fd);
    } catch {
      // Preserve the primary sync failure; never retry an uncertain close.
    }
    throw error;
  }
  closeSync(fd);
}
