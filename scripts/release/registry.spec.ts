import { afterEach, expect, test, vi } from "vite-plus/test";
import { registries } from "./registry.ts";

afterEach(() => vi.unstubAllGlobals());

test.each([
  ["gateway", "@skwinnik/agent-gateway"],
  ["daemon", "@skwinnik/agent-gateway-daemon"],
] as const)("uses the public npm name for %s metadata and tags", async (app, name) => {
  const request = vi.fn().mockResolvedValue(new Response(null, { status: 404 }));
  vi.stubGlobal("fetch", request);
  const command = vi.fn().mockReturnValue(Buffer.from("canary: 0.1.1-canary.2\nlatest: 0.1.0\n"));
  const npm = "https://registry.example.com";
  const registry = registries("artifacts", "skwinnik", command, npm);

  await registry.metadata(app);
  expect(request.mock.calls[0][0]).toBe(npm + "/" + name.replace("/", "%2f"));
  expect(registry.tags(app)).toEqual({ canary: "0.1.1-canary.2", latest: "0.1.0" });
  registry.tag(app, "latest", "0.1.0");
  registry.tag(app, "staging");
  expect(command.mock.calls).toEqual([
    ["npm", ["dist-tag", "ls", name, "--registry=" + npm]],
    ["npm", ["dist-tag", "add", name + "@0.1.0", "latest", "--registry=" + npm]],
    ["npm", ["dist-tag", "rm", name, "staging", "--registry=" + npm]],
  ]);
});
