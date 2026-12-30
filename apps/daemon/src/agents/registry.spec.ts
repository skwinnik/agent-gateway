import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { testHost } from "./test-host";
import { catalog, hostTarget, pinned, selectRegistry } from "./registry";

afterEach(() => vi.unstubAllGlobals());
const signal = new AbortController().signal;
const entry = {
  id: "test",
  name: "Test",
  version: "1.2.3",
  distribution: {
    npx: { package: "@owner/example", args: ["a b"], env: { PROFILE: "work" } },
    uvx: { package: "example==1.0.0", args: ["serve"] },
    binary: { windows: { cmd: "agent", archive: "https://example.test/agent.zip" } },
  },
};
function serve(agents: unknown[]) {
  const fetch = vi.fn(async () => Response.json({ version: "1.0.0", agents }));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

test("complete metadata, missing runners and unsupported targets without asset downloads", async () => {
  const fetch = serve(Array.from({ length: 75 }, (_, n) => ({ ...entry, id: "agent-" + n })));
  const options = await catalog([], signal);
  expect(options).toHaveLength(225);
  expect(options.slice(0, 3).map((o) => o.choice.reason)).toEqual([
    "Requires npx",
    "Requires uvx",
    "No build for " + hostTarget(),
  ]);
  expect(fetch).toHaveBeenCalledOnce();
  await expect(selectRegistry([], signal, options[0].choice)).rejects.toMatchObject({
    code: "unsupported_distribution",
  });
});
test("registry failures and changes fail closed", async () => {
  serve([entry]);
  const [first] = await catalog([], signal);
  for (const change of [
    { version: "2.0.0" },
    ...[{ package: "new" }, { args: ["x"] }, { env: { A: "y" } }].map((delta) => ({
      distribution: { npx: { ...entry.distribution.npx, ...delta } },
    })),
  ]) {
    serve([{ ...entry, ...change }]);
    await expect(selectRegistry([], signal, first.choice)).rejects.toMatchObject({
      code: "selection_changed",
    });
  }
  serve([{}]);
  await expect(catalog([], signal)).rejects.toMatchObject({ code: "registry_unavailable" });
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(Error("offline")));
  await expect(catalog([], signal)).rejects.toMatchObject({ code: "registry_unavailable" });
});
test("runner fixtures preserve package pins, arguments and overrides", async () => {
  const { dir } = testHost();
  for (const tool of ["npx", "uvx"]) writeFileSync(join(dir, tool), "", { mode: 0o700 });
  serve([entry]);
  const [npm, py] = await catalog([dir], signal);
  expect(npm.launch).toMatchObject({
    command: join(dir, "npx"),
    args: ["-y", "@owner/example@1.2.3", "a b"],
    env: { PROFILE: "work" },
  });
  expect(py.launch).toMatchObject({ command: join(dir, "uvx"), args: ["example@1.0.0", "serve"] });
  expect(pinned("uvx", "example@2.3.4", "3.4.5")).toBe("example@2.3.4");
  expect(pinned("npx", "@owner/name@2.3.4", "1.0.0")).toBe("@owner/name@2.3.4");
  for (const bad of ["-v", "name@latest", "git+https://evil", "../pkg", "name@^1.0.1", "pkg==*"])
    for (const tool of ["npx", "uvx"] as const) expect(pinned(tool, bad, "1.0.0")).toBeUndefined();
});
test("changed binary metadata requires review before any asset request", async () => {
  const asset = { cmd: "./tool", archive: "https://example.test/agent.zip" };
  const item = (cmd: string) => ({
    ...entry,
    distribution: { binary: { [hostTarget()]: { ...asset, cmd } } },
  });
  serve([item(asset.cmd)]);
  const [selected] = await catalog([], signal);
  const fetch = serve([item("./different")]);
  await expect(selectRegistry([], signal, selected.choice)).rejects.toMatchObject({
    code: "selection_changed",
  });
  expect(fetch).toHaveBeenCalledOnce();
});
