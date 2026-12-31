import { execFileSync } from "node:child_process";
import { readFileSync, statSync, readdirSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buffer } from "node:stream/consumers";
import { gzipSync } from "node:zlib";
import { pack, type Header } from "tar-stream";
import { test, afterEach, vi, expect } from "vite-plus/test";
import { testHost } from "./test-host";
import { install } from "./install";

const signal = new AbortController().signal;
const asset = { cmd: "./bin/tool", archive: "https://example.test/agent" };
afterEach(() => vi.unstubAllGlobals());
function serve(data: Buffer) {
  vi.stubGlobal("fetch", async () => new Response(new Uint8Array(data)));
}
async function archive(header: Partial<Header> & { name: string }) {
  const tar = pack();
  if (header.type) tar.entry(header).end(Buffer.alloc(0));
  else tar.entry(header, "program");
  tar.finalize();
  return buffer(tar);
}
test("raw, ZIP, compressed tar and bzip2 keep nested commands executable", async () => {
  const host = testHost(true);
  mkdirSync(join(host.home, "bin"));
  writeFileSync(join(host.home, "bin/tool"), "program");
  const tar = await archive({ name: "bin/tool" });
  const gzip = gzipSync(tar);
  const bz = execFileSync("bzip2", ["-c"], { input: tar });
  const zip = execFileSync("zip", ["-q", "-", "bin/tool"], { cwd: host.home });
  for (const [suffix, bytes] of Object.entries({
    "": Buffer.from("program"),
    ".zip": zip,
    ".tar.gz": gzip,
    ".tgz": gzip,
    ".tbz2": bz,
    ".tar.bz2": bz,
  })) {
    serve(bytes);
    const { command, cleanup } = await install(
      host,
      { ...asset, archive: asset.archive + suffix },
      signal,
    );
    expect(command.startsWith(join(host.dir, "runtimes") + "/")).toBe(true);
    expect(readFileSync(command, "utf8")).toBe("program");
    expect(statSync(command).mode & 0o777).toBe(0o700);
    cleanup();
  }
});
test("rejects escaping paths, links, devices, missing commands and overflow without touching existing files", async () => {
  const host = testHost();
  serve(Buffer.from("working"));
  const existing = await install(host, asset, signal);
  const compressed = { ...asset, archive: asset.archive + ".tgz" };
  for (const header of [
    { name: "../outside" },
    { name: "/abs" },
    { name: "other" },
    { name: "bin/tool", type: "symlink", linkname: "x" },
    { name: "bin/tool", type: "link", linkname: "x" },
    { name: "bin/tool", type: "fifo" },
  ] as (Partial<Header> & { name: string })[]) {
    serve(gzipSync(await archive(header)));
    await expect(install(host, compressed, signal)).rejects.toMatchObject({
      code: "invalid_asset",
    });
  }
  serve(gzipSync(await archive({ name: "bin/tool" })));
  await expect(install(host, compressed, signal, 1)).rejects.toThrow();
  await expect(install(host, { ...asset, cmd: "../tool" }, signal)).rejects.toThrow();
  expect(readdirSync(join(host.dir, "runtimes"))).toHaveLength(1);
  expect(readFileSync(existing.command, "utf8")).toBe("working");
});
