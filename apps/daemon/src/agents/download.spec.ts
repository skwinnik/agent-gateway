import { afterEach, test, expect, vi } from "vite-plus/test";
import { download } from "./download";
import { hostTarget } from "./registry";
import { fingerprint } from "./store";

afterEach(() => vi.unstubAllGlobals());
test("map host targets without falling back from musl to glibc", () => {
  for (const [cpu, arch] of [
    ["arm64", "aarch64"],
    ["x64", "x86_64"],
  ]) {
    expect(hostTarget("darwin", cpu)).toBe("darwin-" + arch);
    expect(hostTarget("linux", cpu, true)).toBe("linux-" + arch + "-musl");
    expect(hostTarget("linux", cpu, false)).toBe("linux-" + arch);
  }
  expect(hostTarget("linux", "riscv64")).toBe("unsupported");
});
test("HTTPS only, limited redirects, size, interruption and optional digests", async () => {
  const signal = new AbortController().signal,
    url = "https://example.test/agent";
  const fetch = vi.fn(async () => new Response("payload"));
  vi.stubGlobal("fetch", fetch);
  expect((await download(url, signal)).toString()).toBe("payload");
  expect((await download(url, signal, 7, fingerprint("payload").toUpperCase())).length).toBe(7);
  await expect(download(url, signal, 7, fingerprint("changed"))).rejects.toMatchObject({
    code: "invalid_asset",
  });
  await expect(download(url, signal, 6)).rejects.toMatchObject({ code: "download_failed" });
  fetch.mockImplementationOnce(async () => Response.redirect("http://example.test/"));
  await expect(download(url, signal)).rejects.toThrow("download");
  fetch.mockImplementationOnce(
    async () =>
      new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(Buffer.from("a"));
            c.error(Error());
          },
        }),
      ),
  );
  await expect(download(url, signal)).rejects.toThrow("download");
  fetch.mockClear().mockImplementation(async () => Response.redirect(url));
  await expect(download(url, signal)).rejects.toThrow("download");
  expect(fetch).toHaveBeenCalledTimes(5);
});
