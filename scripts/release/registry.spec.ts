import { afterEach, expect, test, vi } from "vite-plus/test";
import { registries, TemporaryNpmError } from "./registry.ts";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test.each([
  ["gateway", "@skwinnik/agent-gateway"],
  ["daemon", "@skwinnik/agent-gateway-daemon"],
] as const)("uses the public npm name for %s metadata and tags", async (app, name) => {
  const request = vi.fn().mockResolvedValue(new Response(null, { status: 404 }));
  vi.stubGlobal("fetch", request);
  const command = vi.fn().mockReturnValue(Buffer.from("canary: 0.1.1-canary.2\nlatest: 0.1.0\n"));
  const npm = "https://registry.example.com";
  const registry = registries("artifacts", "skwinnik", command, npm);

  expect(await registry.metadata(app)).toEqual({ versions: {}, "dist-tags": {} });
  expect(request.mock.calls[0][0]).toBe(npm + "/" + name.replace("/", "%2f"));
  expect(registry.tags(app)).toEqual({ canary: "0.1.1-canary.2", latest: "0.1.0" });
  registry.tag(app, "latest", "0.1.0");
  expect(command.mock.calls).toEqual([
    ["npm", ["dist-tag", "ls", name, "--registry=" + npm]],
    ["npm", ["dist-tag", "add", name + "@0.1.0", "latest", "--registry=" + npm]],
  ]);
});

test("public npm reads distinguish transient failures from permanent errors", async () => {
  const metadata = { versions: {}, "dist-tags": { latest: "0.1.0" } };
  const request = vi.fn().mockResolvedValueOnce(Response.json(metadata));
  vi.stubGlobal("fetch", request);
  const registry = registries("artifacts", "example", vi.fn());
  const read = () => registry.metadata("daemon");
  expect(await read()).toEqual(metadata);
  for (const status of [408, 429, 503]) {
    request.mockResolvedValueOnce(new Response(null, { status }));
    await expect(read()).rejects.toBeInstanceOf(TemporaryNpmError);
  }
  request.mockRejectedValueOnce(new TypeError("fetch failed"));
  await expect(read()).rejects.toBeInstanceOf(TemporaryNpmError);
  request.mockResolvedValueOnce(new Response(null, { status: 403 }));
  const denied = read();
  await expect(denied).rejects.toThrow("daemon (403)");
  await expect(denied).rejects.not.toBeInstanceOf(TemporaryNpmError);
});

test("a stalled npm request is aborted within its remaining budget", async () => {
  vi.useFakeTimers();
  vi.stubGlobal(
    "fetch",
    (_url: string, { signal }: { signal: AbortSignal }) =>
      new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason))),
  );
  const registry = registries("artifacts", "example", vi.fn());
  const result = expect(registry.metadata("gateway", 250)).rejects.toThrow("gateway (timeout)");
  await vi.advanceTimersByTimeAsync(250);
  await result;
  expect(vi.getTimerCount()).toBe(0);
});

test.each(["stable", "canary"] as const)("publishes both archives under staging-%s", (channel) => {
  const command = vi.fn();
  const registry = registries("artifacts", "skwinnik", command);
  registry.upload("daemon", channel);
  registry.upload("gateway", channel);
  expect(command.mock.calls).toEqual(
    ["daemon", "gateway"].map((app) => [
      "npm",
      [
        "publish",
        `artifacts/${app}.tgz`,
        "--ignore-scripts",
        "--access=public",
        "--tag",
        "staging-" + channel,
        "--registry=https://registry.npmjs.org",
      ],
    ]),
  );
});
