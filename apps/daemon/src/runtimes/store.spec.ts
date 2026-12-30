import { join } from "node:path";
import { statSync, chmodSync, linkSync, readFileSync, symlinkSync, unlinkSync } from "node:fs";
import { expect, test } from "vite-plus/test";
import { storage, writePrivate, readConfig, lock } from "../local";
import { testHost } from "./test-host";
import { readRuntimes, commit, reviewed, recordCheck, listRuntimes } from "./store";

test("absent and hand-written runtimes for the same program", () => {
  const host = testHost();
  expect(readRuntimes(host).runtimes).toEqual({});
  const runtimes = {
    a: { command: "tool" },
    b: { command: "tool", args: ["a b"], env: { PROFILE: "b" } },
  };
  writePrivate(host.runtimes, JSON.stringify({ runtimes }));
  expect(readRuntimes(host).runtimes).toEqual(runtimes);
});

test("unsafe or malformed runtime files never change the independent binding", () => {
  const host = testHost();
  const binding = {
    daemonId: crypto.randomUUID(),
    key: "dk_" + "x".repeat(43),
    url: "wss://example.test",
    headers: [],
  };
  writePrivate(host.config, JSON.stringify(binding));
  const bad = [
    "{",
    "{}",
    '{"agents":{}}',
    '{"runtimes":{},"\\u0072untimes":{}}',
    '{"runtimes":{"x":{"command":"abc","command":"tool"}}}',
    ...[
      { command: " " },
      { command: "a/b" },
      { command: "./tool" },
      { command: "tool", env: { "a-b": "1" } },
      { command: "tool", args: ["\0"] },
      { args: [] },
    ].map((x) => JSON.stringify({ runtimes: { x } })),
    ...["", "-bad", "X", "a".repeat(65)].map((id) =>
      JSON.stringify({ runtimes: { [id]: { command: "a" } } }),
    ),
  ];
  for (const input of bad) {
    writePrivate(host.runtimes, input);
    expect(() => readRuntimes(host)).toThrow("runtimes.json");
    expect(readFileSync(host.runtimes, "utf8")).toBe(input);
  }
  writePrivate(host.runtimes, '{"runtimes":{}}');
  expect(() => readRuntimes({ ...host, uid: host.uid + 1 })).toThrow("runtimes.json");
  chmodSync(host.runtimes, 0o644);
  expect(() => readRuntimes(host)).toThrow("runtimes.json");
  chmodSync(host.runtimes, 0o600);
  linkSync(host.runtimes, host.runtimes + ".link");
  expect(() => readRuntimes(host)).toThrow("runtimes.json");
  unlinkSync(host.runtimes);
  symlinkSync(host.runtimes + ".link", host.runtimes);
  expect(() => readRuntimes(host)).toThrow("runtimes.json");
  expect(readConfig(host)).toEqual(binding);
});
test("rechecks under the write lock and preserves other runtimes on removal", () => {
  const host = testHost();
  const change = { runtimeId: "constructor", revision: readRuntimes(host).revision };
  const release = lock(host, "runtimes");
  expect(() => commit(host, change, { command: "a" }, true)).toThrow("save");
  expect(() => recordCheck(host, change, { status: "passed" })).toThrow("busy");
  release();
  expect(() => commit(host, change, { command: "" }, true)).toThrow("save");
  const saved = commit(host, change, { command: "a" }, true);
  expect(statSync(host.runtimes).mode & 0o777).toBe(0o600);
  expect(() => reviewed(readRuntimes(host), change, true)).toThrow("changed");
  reviewed(readRuntimes(host), saved, false);
  writePrivate(
    host.runtimes,
    '{"runtimes":{"constructor":{"command":"b"},"other":{"command":"c"}}}',
  );
  expect(() => commit(host, saved, { command: "d" })).toThrow("changed");
  const current = readRuntimes(host);
  expect(current.runtimes.constructor).toEqual({ command: "b" });
  const removed = commit(host, { ...saved, revision: current.revision });
  expect(readRuntimes(host)).toEqual({
    revision: removed.revision,
    runtimes: { other: { command: "c" } },
  });
});
test("the public custom runtime is a valid account file", () => {
  const host = testHost();
  const guide = readFileSync("public-docs/runtimes.md", "utf8");
  writePrivate(host.runtimes, guide.split("```json")[1].split("```")[0]);
  expect(readRuntimes(host).runtimes.work.env).toEqual({ AGENT_PROFILE: "work" });
});

test("stale checks cannot attach to new settings and unsafe check files are ignored", () => {
  const host = testHost();
  const runtimeId = "work";
  writePrivate(host.runtimes, JSON.stringify({ runtimes: { work: { command: "tool" } } }));
  const before = readRuntimes(host);
  writePrivate(
    host.runtimes,
    JSON.stringify({ runtimes: { work: { command: "tool", args: ["changed"] } } }),
  );
  const { revision, runtimes } = readRuntimes(host);
  expect(() =>
    recordCheck(host, { runtimeId, revision: before.revision }, { status: "passed" }),
  ).toThrow("changed");
  expect(listRuntimes(host, runtimes)[0].lastCheck).toBeUndefined();
  writePrivate(host.runtimeChecks, "invalid");
  expect(listRuntimes(host, runtimes)[0].lastCheck).toBeUndefined();
  recordCheck(host, { runtimeId, revision }, { status: "passed" });
  expect(listRuntimes(host, runtimes)[0].lastCheck).toEqual({ status: "passed" });
  chmodSync(host.runtimeChecks, 0o644);
  expect(listRuntimes(host, runtimes)[0].lastCheck).toBeUndefined();
  unlinkSync(host.runtimeChecks);
  symlinkSync(host.runtimes, host.runtimeChecks);
  recordCheck(host, { runtimeId, revision }, { status: "passed" });
  expect(listRuntimes(host, runtimes)[0].lastCheck).toBeUndefined();
  expect(readRuntimes(host).revision).toBe(revision);
});

test("daemon ownership and runtime edits use independent locks", () => {
  const host = testHost();
  const release = lock(host, "daemon");
  try {
    expect(statSync(join(host.dir, "runtime.lock")).isFile()).toBe(true);
    expect(() => lock(host, "daemon")).toThrow("already running");
    commit(
      host,
      { runtimeId: "work", revision: readRuntimes(host).revision },
      { command: "tool" },
      true,
    );
    expect(statSync(join(host.dir, "runtimes.lock")).isFile()).toBe(true);
  } finally {
    release();
  }
});

test("storage checks the longer runtime socket path before binding", () => {
  const host = testHost();
  expect(host.runtimeSocket).toBe(join(host.dir, "runtimes.sock"));
  expect(() => storage({ ...host, runtimeSocket: "a".repeat(108) })).toThrow("too long");
});
