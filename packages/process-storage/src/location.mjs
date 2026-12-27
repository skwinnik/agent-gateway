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
import { spawnSync } from "node:child_process";
import { join, isAbsolute, normalize } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { maxDatabaseBytes, validate } from "./schema.mjs";

const suffixes = ["", "-wal", "-shm", "-journal"];
// SQLite's Unix VFS supports 512-byte paths. Reserve the terminating byte
// and the longest generated scratch/sidecar path before any filesystem mutation.
const inspectionTail = "/.storage-inspect-XXXXXX/state.sqlite-journal";
function stat(path) {
  try {
    return lstatSync(path, { bigint: true });
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}
function owner(s) {
  return s.uid === BigInt(process.geteuid());
}
// Private pure validators: callers supply the effective owner alongside lstat.
export function protectDirectory(s, expectedOwner) {
  if (!s.isDirectory() || s.uid !== expectedOwner || (s.mode & 0o7777n) !== 0o700n)
    throw new Error("Unprotected storage directory");
}
export function protectFile(s, expectedOwner) {
  if (!s.isFile() || s.uid !== expectedOwner || (s.mode & 0o7777n) !== 0o600n || s.nlink !== 1n)
    throw new Error("Unprotected storage file");
}
export function location(stateDir, create = false) {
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
        if (error.code !== "EEXIST") throw error;
      }
      s = stat(current);
    }
    if (!s) throw new Error("Storage missing");
    if (!s.isDirectory() || s.isSymbolicLink()) throw new Error("Unsafe storage directory");
    const mode = Number(s.mode & 0o7777n);
    if (i === parts.length - 1) {
      protectDirectory(s, BigInt(process.geteuid()));
    } else {
      // A root-owned sticky ancestor protects owned child entries from other users.
      const sticky = s.uid === 0n && (mode & 0o1000) !== 0;
      if ((!owner(s) && s.uid !== 0n) || ((mode & 0o022) !== 0 && !sticky))
        throw new Error("Unsafe ancestor replacement access");
    }
  }
  return join(stateDir, "state.sqlite");
}
export function inventory(file) {
  return suffixes.map((suffix) => {
    const s = stat(file + suffix);
    if (!s) return null;
    protectFile(s, BigInt(process.geteuid()));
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
export function same(a, b) {
  return (
    JSON.stringify(a, (_, v) => (typeof v === "bigint" ? String(v) : v)) ===
    JSON.stringify(b, (_, v) => (typeof v === "bigint" ? String(v) : v))
  );
}
export function identity(a, b) {
  return a && b && a.dev === b.dev && a.ino === b.ino;
}
function device(dev) {
  return [
    ((dev >> 8n) & 0xfffn) | ((dev >> 32n) & 0xfffff000n),
    (dev & 0xffn) | ((dev >> 12n) & 0xffffff00n),
  ];
}
export function unlocked(files) {
  if (process.platform !== "linux") throw new Error("Quiescent inspection requires Linux locks");
  const locks = readFileSync("/proc/locks", "utf8");
  for (const line of locks.split("\n")) {
    if (!line) continue;
    const match = /\s([0-9a-f]+):([0-9a-f]+):(\d+)\s/i.exec(line);
    if (!match) throw new Error("Unrecognized lock inventory");
    for (const file of files.filter(Boolean)) {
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
export function checkCapacity(stateDir, files) {
  const capacity = statfsSync(stateDir, { bigint: true });
  if (capacity.bsize <= 0n || capacity.bavail < 0n)
    throw new Error("Storage inspection capacity unavailable");
  const rounded = (bytes) => ((bytes + capacity.bsize - 1n) / capacity.bsize) * capacity.bsize;
  const copyBytes = rounded(files[0]?.size ?? 0n) + rounded(files[1]?.size ?? 0n);
  // Leave three times the copy size plus 64 MiB for rebuilt SHM, filesystem
  // overhead and working data. bavail excludes space reserved from this user.
  // This is a point-in-time check, not a reservation against other users.
  if (capacity.bavail * capacity.bsize < copyBytes * 4n + 64n * 1024n * 1024n)
    throw new Error("Insufficient storage inspection capacity");
}
export function preflight(stateDir, role) {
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
  let db;
  try {
    // A separate descriptor-owning process cannot release a parent thread's
    // SQLite POSIX locks, even if a cooperative worker acquires one mid-copy.
    const copied = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        copyFiles,
        file,
        scratch,
        JSON.stringify(before.slice(0, 2), (_, value) =>
          typeof value === "bigint" ? String(value) : value,
        ),
      ],
      {
        env: {},
        encoding: "utf8",
        maxBuffer: 4096,
        timeout: 5000,
        killSignal: "SIGKILL",
      },
    );
    if (copied.error || copied.status !== 0) throw new Error("Bounded storage inspection failed");
    const after = inventory(file);
    unlocked(after);
    if (!same(before, after)) throw new Error("Storage changed during inspection");
    db = new DatabaseSync(join(scratch, "state.sqlite"), { readOnly: true, timeout: 0 });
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
export function flush(path) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  syncAndClose(fd);
}
export function syncAndClose(fd) {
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

// Standard bounded file copying only; validation and quiescence checks remain
// outside the child. Snapshot sizes bound disk usage and work; a fixed buffer
// bounds copy memory without imposing a maximum recoverable WAL size.
// No original SQLite connection is opened in this process.
const copyFiles = `
import { constants, openSync, closeSync, readSync, writeSync, fstatSync } from "node:fs";
import { join } from "node:path";
const [file, scratch, encoded] = process.argv.slice(1);
const expected = JSON.parse(encoded);
const buffer = Buffer.alloc(64 * 1024);
for (const [index, suffix] of ["", "-wal"].entries()) {
  const snapshot = expected[index];
  if (!snapshot) continue;
  const fd = openSync(file + suffix, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  let out;
  const check = () => {
    const s = fstatSync(fd, { bigint: true });
    if (!s.isFile() || String(s.dev) !== snapshot.dev || String(s.ino) !== snapshot.ino ||
        String(s.size) !== snapshot.size || String(s.mtimeNs) !== snapshot.mtime ||
        String(s.ctimeNs) !== snapshot.ctime) throw new Error("Inspection source changed");
  };
  try {
    check();
    out = openSync(join(scratch, "state.sqlite" + suffix), "wx", 0o600);
    let remaining = BigInt(snapshot.size);
    while (remaining > 0n) {
      const count = readSync(fd, buffer, 0, Number(remaining < BigInt(buffer.length) ? remaining : BigInt(buffer.length)), null);
      if (!count) throw new Error("Inspection source truncated");
      let written = 0;
      while (written < count) {
        const n = writeSync(out, buffer, written, count - written);
        if (!n) throw new Error("Inspection copy stalled");
        written += n;
      }
      remaining -= BigInt(count);
    }
    if (readSync(fd, buffer, 0, 1, null)) throw new Error("Inspection source grew");
    check();
  } finally {
    try { if (out !== undefined) closeSync(out); } finally { closeSync(fd); }
  }
}
`;
