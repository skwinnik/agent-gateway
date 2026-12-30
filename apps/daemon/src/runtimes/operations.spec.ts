import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, test, expect, vi } from "vite-plus/test";
import { readReply, type RuntimeCall, type Selection } from "@agent-gateway/protocol";
import { writePrivate, type Host } from "../local";
import { testHost } from "./test-host";
import { hostTarget } from "./registry";
import { fingerprint, readRuntimes } from "./store";
import { dispatch } from "./operations";

const fixture = join(import.meta.dirname, "fixture.ts");
const program = readFileSync(fixture, "utf8");
const runtimeId = "work";
function commands(host: Host, signal = new AbortController().signal): RuntimeCall {
  return async (method, params) => {
    const reply = await dispatch(
      host,
      JSON.stringify({ jsonrpc: "2.0", id: crypto.randomUUID(), method, params }),
      signal,
    );
    return readReply(method, JSON.parse(reply!));
  };
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
test.each(["custom", "detected", "binary", "npx", "uvx"])(
  "explicit %s add, replace and offline check by ID",
  async (kind) => {
    const host = testHost(),
      call = commands(host);
    const path = join(host.home, "bin");
    mkdirSync(path);
    vi.stubEnv("PATH", path);
    for (const tool of ["hermes-acp", "npx", "uvx"])
      writeFileSync(join(path, tool), program, { mode: 0o700 });
    let selection: Selection;
    if (kind === "custom")
      selection = {
        kind,
        command: "hermes-acp",
        args: ["private-arg"],
        env: { PROFILE: "private-env" },
      };
    else if (kind === "detected") {
      const { id, fingerprint } = (await call("runtimes.discover", {})).candidates[0];
      selection = { kind, id, fingerprint };
    } else {
      const dist =
        kind === "binary"
          ? { [hostTarget()]: { cmd: "bin/tool", archive: "https://example.test/asset" } }
          : { package: "example" };
      vi.stubGlobal("fetch", async (url: URL) =>
        url.host === "example.test"
          ? new Response(program)
          : Response.json({
              version: "1.0.0",
              agents: [
                { id: "test", name: "Test", version: "1.0.0", distribution: { [kind]: dist } },
              ],
            }),
      );
      const { registryId, version, distribution, fingerprint } = (
        await call("runtimes.registry", {})
      ).choices[0];
      selection = { kind: "registry", registryId, version, distribution, fingerprint };
    }
    const change = { runtimeId, selection, revision: readRuntimes(host).revision };
    const saved = await call("runtimes.add", change);
    expect(saved.check.protocolVersion).toBe(1);
    expect((await call("runtimes.list", {})).runtimes[0].lastCheck).toEqual({ status: "passed" });
    await expect(
      call("runtimes.add", { ...change, revision: saved.revision }),
    ).rejects.toMatchObject({ code: "duplicate_id" });
    const replaced = await call("runtimes.replace", { ...change, revision: saved.revision });
    expect((await call("runtimes.list", {})).runtimes[0].lastCheck).toEqual({ status: "passed" });
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(Error()));
    expect(await call("runtimes.check", { runtimeId })).toEqual(replaced);
    expect(JSON.stringify([await call("runtimes.list", {}), replaced])).not.toContain("private-");
    const command = readRuntimes(host).runtimes.work.command;
    await call("runtimes.remove", { runtimeId, revision: replaced.revision });
    expect(existsSync(command)).toBe(true);
  },
);
test("the last completed check follows the saved definition without changing its revision", async () => {
  const host = testHost();
  const call = commands(host);
  const definition = {
    command: process.execPath,
    args: [fixture, "private-arg"],
    env: { PROFILE: "private-env" },
  };
  const config = JSON.stringify({ runtimes: { work: definition, second: definition } });
  writePrivate(host.runtimes, config);
  const list = () => commands({ ...host })("runtimes.list", {});
  const initial = await list();
  expect(initial.runtimes.every((a) => !a.lastCheck)).toBe(true);
  expect(existsSync(host.runtimeChecks)).toBe(false);
  vi.stubEnv("MODE", "full");
  const first = await call("runtimes.check", { runtimeId });
  expect(first).toMatchObject({ runtimeId, check: { name: "Tést", version: "2.1" } });
  const passed = await list();
  expect(passed.runtimes[0].lastCheck).toEqual({ status: "passed" });
  expect(passed.runtimes[1].lastCheck).toBeUndefined();
  expect(statSync(host.runtimeChecks).mode & 0o777).toBe(0o600);
  expect(readFileSync(host.runtimeChecks, "utf8")).not.toMatch(/private-|PROFILE|Tést|loadSession/);
  vi.stubEnv("MODE", "auth");
  await expect(call("runtimes.check", { runtimeId })).rejects.toMatchObject({
    code: "auth_required",
  });
  const failed = await list();
  expect(failed.runtimes[0].lastCheck).toEqual({ status: "failed", code: "auth_required" });
  expect(failed.revision).toBe(initial.revision);
  expect(readFileSync(host.runtimes, "utf8")).toBe(config);
  vi.stubEnv("MODE", "full");
  await call("runtimes.check", { runtimeId });
  expect(await list()).toEqual(passed);
  await expect(
    call("runtimes.replace", {
      runtimeId,
      revision: passed.revision,
      selection: { kind: "custom", command: "/does-not-exist" },
    }),
  ).rejects.toMatchObject({ code: "launch_failed" });
  expect(await list()).toEqual(passed);
  expect(await call("runtimes.check", { runtimeId: "second" })).toEqual({
    ...first,
    runtimeId: "second",
  });
  writePrivate(
    host.runtimes,
    JSON.stringify({
      runtimes: {
        work: { ...definition, env: { PROFILE: "changed" } },
        second: definition,
      },
    }),
  );
  const changed = await list();
  expect(changed.runtimes[0].lastCheck).toBeUndefined();
  expect(changed.runtimes[1].lastCheck).toEqual({ status: "passed" });
  await call("runtimes.remove", { runtimeId: "second", revision: changed.revision });
  writePrivate(host.runtimes, config);
  expect(await list()).toEqual(initial);
});
test("cancelling a recheck preserves the last completed result", async () => {
  const host = testHost();
  const call = commands(host);
  const controller = new AbortController();
  const definition = { command: process.execPath, args: [fixture] };
  writePrivate(host.runtimes, JSON.stringify({ runtimes: { work: definition } }));
  vi.stubEnv("MODE", "full");
  await call("runtimes.check", { runtimeId });
  const trace = join(host.dir, "trace");
  vi.stubEnv("TRACE", trace);
  vi.stubEnv("MODE", "hang");
  const pending = commands(host, controller.signal)("runtimes.check", { runtimeId });
  await expect.poll(() => existsSync(trace)).toBe(true);
  controller.abort();
  await expect(pending).rejects.toMatchObject({ code: "cancelled" });
  expect((await call("runtimes.list", {})).runtimes[0].lastCheck).toEqual({ status: "passed" });
});
test("failed binary install or check preserves the previous runtime and removes new files", async () => {
  const host = testHost(),
    call = commands(host);
  writePrivate(host.runtimes, JSON.stringify({ runtimes: { work: { command: "previous" } } }));
  vi.stubGlobal("fetch", async (url: URL) =>
    url.host === "example.test"
      ? new Response(program)
      : Response.json({
          version: "1.0.0",
          agents: [
            {
              id: "test",
              name: "Test",
              version: "1.0.0",
              distribution: {
                binary: {
                  [hostTarget()]: {
                    cmd: "agent",
                    archive: "https://example.test/asset",
                    env: { MODE: "auth" },
                  },
                },
              },
            },
          ],
        }),
  );
  const { registryId, version, distribution, fingerprint } = (await call("runtimes.registry", {}))
    .choices[0];
  const change = {
    runtimeId,
    revision: readRuntimes(host).revision,
    selection: { kind: "registry" as const, registryId, version, distribution, fingerprint },
  };
  await expect(call("runtimes.replace", change)).rejects.toMatchObject({ code: "auth_required" });
  expect(readdirSync(join(host.dir, "runtimes"))).toEqual([]);
  expect(readRuntimes(host).runtimes.work.command).toBe("previous");
});
test("no automatic checks, stale or cancelled checks cannot commit", async () => {
  const host = testHost(),
    TRACE = join(host.dir, "trace");
  const controller = new AbortController(),
    call = commands(host, controller.signal);
  const selection = {
    kind: "custom" as const,
    command: process.execPath,
    args: [fixture],
    env: { TRACE, MODE: "hang" },
  };
  const change = { runtimeId, revision: readRuntimes(host).revision, selection };
  writePrivate(host.runtimes, '{"runtimes":{}}');
  const list = await call("runtimes.list", {});
  await expect(call("runtimes.add", change)).rejects.toMatchObject({ code: "stale_revision" });
  expect(existsSync(TRACE)).toBe(false);
  const pending = call("runtimes.add", { ...change, revision: list.revision });
  await expect.poll(() => existsSync(TRACE)).toBe(true);
  controller.abort();
  await expect(pending).rejects.toMatchObject({ code: "cancelled" });
  const next = commands(host)("runtimes.add", {
    ...change,
    revision: list.revision,
    selection: { ...selection, env: { MODE: "full" } },
  });
  writePrivate(host.runtimes, '{"runtimes":{"new":{"command":"abc"}}}');
  await expect(next).rejects.toMatchObject({ code: "stale_revision" });
  expect(Object.keys(readRuntimes(host).runtimes)).toEqual(["new"]);
});

test("manual transfer preserves both IDs, an installed program and matching checks only", async () => {
  const host = testHost();
  const call = commands(host);
  const old = join(host.dir, "agents.json");
  const checks = join(host.dir, "agent-checks.json");
  const trace = join(host.dir, "trace");
  mkdirSync(join(host.dir, "agents"));
  const command = join(host.dir, "agents", "tool");
  writeFileSync(command, program, { mode: 0o700 });
  const work = { command, args: ["one"], env: { TRACE: trace } };
  const home = { ...work, args: ["two"] };
  const original = JSON.stringify({ agents: { work, home } });
  const cache = JSON.stringify({
    [fingerprint(JSON.stringify(["work", work]))]: { status: "passed" },
  });
  writePrivate(old, original);
  writePrivate(checks, cache);
  expect((await call("runtimes.list", {})).runtimes).toEqual([]);
  const target = join(host.dir, "runtimes.json");
  writePrivate(target, JSON.stringify({ runtimes: { existing: { command: "other" } } }));
  expect((await call("runtimes.list", {})).runtimes).toEqual([
    { runtimeId: "existing", command: "other" },
  ]);
  const { agents } = JSON.parse(readFileSync(old, "utf8"));
  writePrivate(target, JSON.stringify({ runtimes: { ...readRuntimes(host).runtimes, ...agents } }));
  writePrivate(join(host.dir, "runtime-checks.json"), readFileSync(checks, "utf8"));
  const list = await call("runtimes.list", {});
  expect(list.runtimes).toEqual([
    { runtimeId: "existing", command: "other" },
    { runtimeId: "work", command, lastCheck: { status: "passed" } },
    { runtimeId: "home", command },
  ]);
  expect(existsSync(trace)).toBe(false);
  await call("runtimes.check", { runtimeId: "home" });
  expect(JSON.parse(readFileSync(trace, "utf8")).args).toEqual(["two"]);
  expect(readFileSync(old, "utf8")).toBe(original);
  expect(readFileSync(checks, "utf8")).toBe(cache);
});
