import { chmodSync, createWriteStream, mkdirSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip, crc32 } from "node:zlib";
import { extract } from "tar-stream";
import unbzip from "unbzip2-stream";
import { fromBufferPromise } from "yauzl";
import { RuntimeError } from "@agent-gateway/protocol";
import { privatePath, type Host } from "../local";
import { download } from "./download";
import type { Asset } from "./registry";

function inside(dir: string, name: string) {
  if (
    !name ||
    name.startsWith("/") ||
    name.includes("\\") ||
    name.split("/").includes("..") ||
    /^[a-z]:|[\p{Cc}\p{Cf}]/iu.test(name)
  )
    throw Error();
  return join(dir, name);
}

async function unpack(dir: string, asset: Asset, data: Buffer, signal: AbortSignal, limit: number) {
  const command = inside(dir, asset.cmd);
  const path = new URL(asset.archive).pathname.toLowerCase();
  let count = 0,
    bytes = 0;
  async function save(
    name: string,
    directory: boolean,
    mode: number,
    body?: Readable,
    crc?: number,
  ) {
    signal.throwIfAborted();
    if (++count > 8192) throw Error();
    const file = inside(dir, name);
    mkdirSync(directory ? file : dirname(file), { recursive: true, mode: 0o700 });
    if (directory) return;
    if (!body) throw Error();
    let checksum = 0;
    const bound = new Transform({
      transform(chunk: Buffer, _, next) {
        if ((bytes += chunk.length) > limit) return next(Error());
        if (crc !== undefined) checksum = crc32(chunk, checksum);
        next(null, chunk);
      },
    });
    await pipeline(
      body,
      bound,
      createWriteStream(file, { flags: "wx", mode: mode & 0o111 ? 0o700 : 0o600 }),
      { signal },
    );
    if (crc !== undefined && crc !== checksum) throw Error();
  }
  if (path.endsWith(".zip")) {
    const zip = await fromBufferPromise(data, { strictFileNames: true });
    try {
      for await (const entry of zip.eachEntry()) {
        const mode = entry.externalFileAttributes >>> 16;
        const directory = entry.fileName.endsWith("/");
        const type = mode & 0o170000;
        if (
          (type && type !== (directory ? 0o040000 : 0o100000)) ||
          entry.uncompressedSize + bytes > limit ||
          entry.isEncrypted()
        )
          throw Error();
        await save(
          entry.fileName,
          directory,
          mode,
          directory ? undefined : await zip.openReadStreamPromise(entry),
          entry.crc32,
        );
      }
    } finally {
      zip.close();
    }
  } else if (/\.(tar\.gz|tgz|tar\.bz2|tbz2)$/.test(path)) {
    const tar = extract();
    tar.on("entry", (header, body, next) => {
      if (
        (header.type !== "file" && header.type !== "directory") ||
        header.linkname ||
        (header.size ?? 0) + bytes > limit
      )
        return next(Error());
      save(header.name, header.type === "directory", header.mode ?? 0, Readable.from(body)).then(
        () => {
          body.resume();
          next();
        },
        next,
      );
    });
    let expanded = 0;
    const bound = new Transform({
      transform(chunk, _, next) {
        if ((expanded += chunk.length) > limit + 16 * 1024 * 1024) return next(Error());
        next(null, chunk);
      },
    });
    async function* chunks() {
      for (let i = 0; i < data.length; i += 65536) {
        signal.throwIfAborted();
        yield data.subarray(i, i + 65536);
      }
    }
    await pipeline(chunks(), path.endsWith("bz2") ? bzipDecoder() : createGunzip(), bound, tar, {
      signal,
    });
  } else await save(asset.cmd, false, 0o700, Readable.from(data));
  if (!statSync(command).isFile() || !statSync(command).size) throw Error();
  chmodSync(command, 0o700);
  return command;
}

export async function install(
  host: Host,
  asset: Asset,
  signal: AbortSignal,
  expandedLimit = 512 * 1024 * 1024,
) {
  const root = join(host.dir, "runtimes");
  if (!privatePath(host, root, true)) mkdirSync(root, { mode: 0o700 });
  const dir = mkdtempSync(join(root, "install-"));
  const cleanup = () => rmSync(dir, { recursive: true, force: true });
  try {
    inside(dir, asset.cmd);
    const bytes = await download(asset.archive, signal, undefined, asset.sha256);
    const command = await unpack(dir, asset, bytes, signal, expandedLimit);
    return { command, cleanup };
  } catch (error) {
    cleanup();
    if (error instanceof RuntimeError) throw error;
    throw new RuntimeError("invalid_asset");
  }
}

// Adapt the synchronous legacy through stream to pipeline's lifecycle.
function bzipDecoder() {
  const decoder = unbzip();
  const stream = new Transform({
    transform(chunk, _, next) {
      decoder.write(chunk);
      next();
    },
    flush(next) {
      decoder.end();
      next();
    },
  });
  decoder.on("data", (chunk) => stream.push(chunk));
  decoder.on("error", (error) => stream.destroy(error));
  return stream;
}
