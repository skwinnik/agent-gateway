import {
  constants,
  openSync,
  closeSync,
  readSync,
  writeSync,
  fstatSync,
  lstatSync,
  realpathSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, normalize } from "node:path";
import { checkCapacity, inventory, location, same, unlocked } from "./location.ts";
import { maxDatabaseBytes } from "./schema.ts";

type Snapshot = {
  dev: string;
  ino: string;
  size: string;
  blocks: string;
  mtime: string;
  ctime: string;
};
function isSnapshot(value: unknown): value is Snapshot {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  if (!(
    "dev" in value &&
    "ino" in value &&
    "size" in value &&
    "blocks" in value &&
    "mtime" in value &&
    "ctime" in value
  ))
    return false;
  return [value.dev, value.ino, value.size, value.blocks, value.mtime, value.ctime].every(
    (field) => typeof field === "string" && /^\d+$/.test(field),
  );
}

export function runCopyChild(): void {
  if (process.env.AGENT_GATEWAY_COPY_CHILD !== "1") return;
  const channel = fstatSync(0);
  if (process.argv.length !== 2 || (!channel.isFIFO() && !channel.isSocket()))
    throw new Error("Copy channel unavailable");
  const input = Buffer.alloc(4097);
  let encoded = "";
  for (;;) {
    const count = readSync(0, input, 0, input.length, null);
    if (!count) break;
    encoded += input.subarray(0, count).toString("utf8");
    if (Buffer.byteLength(encoded) > 4096) throw new Error("Copy request too large");
  }
  const request: unknown = JSON.parse(encoded);
  if (
    typeof request !== "object" ||
    request === null ||
    Array.isArray(request) ||
    Object.keys(request).sort().join() !== "files,scratch,stateDir" ||
    !("stateDir" in request) ||
    typeof request.stateDir !== "string" ||
    !("scratch" in request) ||
    typeof request.scratch !== "string" ||
    !("files" in request) ||
    !Array.isArray(request.files) ||
    request.files.length !== 2
  )
    throw new Error("Invalid copy request");
  const { stateDir, scratch } = request;
  const expected: unknown[] = request.files;
  const file = location(stateDir);
  if (
    !isAbsolute(file) ||
    !isAbsolute(scratch) ||
    normalize(file) !== file ||
    normalize(scratch) !== scratch ||
    basename(file) !== "state.sqlite" ||
    dirname(file) !== dirname(scratch) ||
    !/^\.storage-inspect-[A-Za-z0-9]{6}$/.test(basename(scratch)) ||
    realpathSync(file) !== file ||
    realpathSync(scratch) !== scratch
  )
    throw new Error("Invalid copy request");
  const owner = process.geteuid?.();
  if (owner === undefined) throw new Error("Effective owner unavailable");
  for (const directory of [dirname(file), scratch]) {
    const stat = lstatSync(directory);
    if (!stat.isDirectory() || stat.uid !== owner || (stat.mode & 0o7777) !== 0o700)
      throw new Error("Unprotected copy directory");
  }
  if (!expected.every((item) => item === null || isSnapshot(item)))
    throw new Error("Invalid copy inventory");
  const current = inventory(file);
  if (!current[0] || current[0].size > BigInt(maxDatabaseBytes) || current[3])
    throw new Error("Invalid storage inventory");
  unlocked(current);
  checkCapacity(stateDir, current);
  if (!same(current.slice(0, 2), expected)) throw new Error("Storage inventory changed");
  const buffer = Buffer.alloc(64 * 1024);
  for (const [index, suffix] of ["", "-wal"].entries()) {
    const snapshot: unknown = expected[index];
    if (snapshot === null) continue;
    if (!isSnapshot(snapshot)) throw new Error("Invalid copy snapshot");

    const fd = openSync(
      file + suffix,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    let out;
    const check = () => {
      const s = fstatSync(fd, { bigint: true });
      if (
        !s.isFile() ||
        s.uid !== BigInt(owner) ||
        (s.mode & 0o7777n) !== 0o600n ||
        s.nlink !== 1n ||
        String(s.dev) !== snapshot.dev ||
        String(s.ino) !== snapshot.ino ||
        String(s.size) !== snapshot.size ||
        String(s.mtimeNs) !== snapshot.mtime ||
        String(s.ctimeNs) !== snapshot.ctime
      )
        throw new Error("Inspection source changed");
    };
    try {
      check();
      out = openSync(join(scratch, "state.sqlite" + suffix), "wx", 0o600);
      let remaining = BigInt(snapshot.size);
      while (remaining > 0n) {
        const count = readSync(
          fd,
          buffer,
          0,
          Number(remaining < BigInt(buffer.length) ? remaining : BigInt(buffer.length)),
          null,
        );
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
      try {
        if (out !== undefined) closeSync(out);
      } finally {
        closeSync(fd);
      }
    }
  }
}
