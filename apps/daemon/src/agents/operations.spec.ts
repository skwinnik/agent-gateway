import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { afterEach, test, expect, vi } from "vite-plus/test";
import { readReply, type AgentCall, type Selection } from "@agent-gateway/protocol";
import { writePrivate, type Host } from "../local";
import { testHost } from "./test-host";
import { hostTarget } from "./registry";
import { readAgents } from "./store";
import { dispatch } from "./operations";

const fixture = join(import.meta.dirname, "fixture.ts");
const program = readFileSync(fixture, "utf8");
const agentId = "work";
function commands(host: Host, signal = new AbortController().signal): AgentCall {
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
      const { id, fingerprint } = (await call("agents.discover", {})).candidates[0];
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
      const { registryId, version, distribution, fingerprint } = (await call("agents.registry", {}))
        .choices[0];
      selection = { kind: "registry", registryId, version, distribution, fingerprint };
    }
    const change = { agentId, selection, revision: readAgents(host).revision };
    const saved = await call("agents.add", change);
    expect(saved.check.protocolVersion).toBe(1);
    await expect(call("agents.add", { ...change, revision: saved.revision })).rejects.toMatchObject(
      { code: "duplicate_id" },
    );
    const replaced = await call("agents.replace", { ...change, revision: saved.revision });
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(Error()));
    expect(await call("agents.check", { agentId })).toEqual(replaced);
    expect(JSON.stringify([await call("agents.list", {}), replaced])).not.toContain("private-");
    const command = readAgents(host).agents.work.command;
    await call("agents.remove", { agentId, revision: replaced.revision });
    expect(existsSync(command)).toBe(true);
  },
);
test("failed binary install or check preserves the previous profile and removes new files", async () => {
  const host = testHost(),
    call = commands(host);
  writePrivate(host.agents, JSON.stringify({ agents: { work: { command: "previous" } } }));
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
  const { registryId, version, distribution, fingerprint } = (await call("agents.registry", {}))
    .choices[0];
  const change = {
    agentId,
    revision: readAgents(host).revision,
    selection: { kind: "registry" as const, registryId, version, distribution, fingerprint },
  };
  await expect(call("agents.replace", change)).rejects.toMatchObject({ code: "auth_required" });
  expect(readdirSync(join(host.dir, "agents"))).toEqual([]);
  expect(readAgents(host).agents.work.command).toBe("previous");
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
  const change = { agentId, revision: readAgents(host).revision, selection };
  writePrivate(host.agents, '{"agents":{}}');
  const list = await call("agents.list", {});
  await expect(call("agents.add", change)).rejects.toMatchObject({ code: "stale_revision" });
  expect(existsSync(TRACE)).toBe(false);
  const pending = call("agents.add", { ...change, revision: list.revision });
  await expect.poll(() => existsSync(TRACE)).toBe(true);
  controller.abort();
  await expect(pending).rejects.toMatchObject({ code: "cancelled" });
  const next = commands(host)("agents.add", {
    ...change,
    revision: list.revision,
    selection: { ...selection, env: { MODE: "full" } },
  });
  writePrivate(host.agents, '{"agents":{"new":{"command":"abc"}}}');
  await expect(next).rejects.toMatchObject({ code: "stale_revision" });
  expect(Object.keys(readAgents(host).agents)).toEqual(["new"]);
});
