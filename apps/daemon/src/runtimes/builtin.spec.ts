import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, vi } from "vite-plus/test";
import { piId } from "@agent-gateway/protocol";
import { testHost } from "./test-host";
import { piLaunch } from "./builtin";
import { dispatch } from "./operations";
import { resolveRuntime } from "./process";
import { localCall } from "./socket";
import { commands } from "./cli";
import { writePrivate } from "../local";

test("clean worktrees list Pi without files or processes and keep independent checks", async () => {
  const host = testHost(true),
    other = testHost(true);
  const signal = AbortSignal.timeout(10000);
  const raw = JSON.stringify({
    jsonrpc: "2.0",
    id: crypto.randomUUID(),
    method: "runtimes.list",
    params: {},
  });
  const list = JSON.parse((await dispatch(host, raw, signal, false, true))!).result;
  expect(list.runtimes).toEqual([{ runtimeId: piId, builtin: true }]);
  expect(readdirSync(host.dir)).toEqual([]);
  expect(JSON.parse((await dispatch(host, raw, signal))!).result.runtimes).toEqual([]);
  const print = vi.fn();
  const call = localCall(host, signal, print);
  await commands(call, ["list"], print);
  expect(print).toHaveBeenCalledWith("builtin:pi Built-in");
  await commands(call, ["check", piId], print);
  expect(print).toHaveBeenCalledWith(expect.stringContaining("append, replace"));
  const checked = await call("runtimes.list", {});
  expect(checked).toMatchObject({
    revision: list.revision,
    runtimes: [{ lastCheck: { status: "passed", instructionModes: ["append", "replace"] } }],
  });
  expect(existsSync(host.runtimes)).toBe(false);
  const [unverified] = (await localCall(other, signal, print)("runtimes.list", {})).runtimes;
  expect(unverified.lastCheck).toBeUndefined();
  expect(unverified).not.toHaveProperty("workspaceRoot");
  await expect(commands(call, ["remove", piId], print)).rejects.toMatchObject({
    code: "runtime_read_only",
  });
  writePrivate(host.runtimes, '{"runtimes":{"builtin:pi":{"command":"fake"}}}');
  await expect(call("runtimes.list", {})).rejects.toMatchObject({ code: "invalid_config" });
}, 15000);

test("editable pi is independent and only its current definition supplies check metadata", async () => {
  const host = testHost();
  const call = localCall(host, AbortSignal.timeout(10000), () => {});
  const initial = await call("runtimes.list", {});
  const selection = {
    kind: "custom" as const,
    command: process.execPath,
    args: [join(import.meta.dirname, "fixture.ts")],
    env: { SYSTEM_PROMPT: "{}" },
  };
  const add = { runtimeId: piId, selection, revision: initial.revision };
  for (const method of ["runtimes.add", "runtimes.replace", "runtimes.remove"] as const)
    await expect(
      call(
        method,
        method === "runtimes.remove" ? { runtimeId: piId, revision: add.revision } : add,
      ),
    ).rejects.toMatchObject({ code: "invalid_request" });
  const saved = await call("runtimes.add", { ...add, runtimeId: "pi" });
  expect(saved.check.instructionModes).toEqual(["append"]);
  expect(resolveRuntime(host, piId, host.dir)).toBe(piLaunch);
  expect(resolveRuntime(host, "pi", host.dir)).toMatchObject({ command: process.execPath });
  const changed = await call("runtimes.replace", {
    runtimeId: "pi",
    revision: saved.revision,
    selection: { ...selection, env: {} },
  });
  expect((await call("runtimes.list", {})).runtimes[1].lastCheck).toEqual({
    status: "passed",
    instructionModes: [],
  });
  await call("runtimes.remove", { runtimeId: "pi", revision: changed.revision });
  expect(JSON.parse(readFileSync(host.runtimes, "utf8")).runtimes).toEqual({});
  expect((await call("runtimes.list", {})).runtimes.map((r) => r.runtimeId)).toEqual([piId]);
});
