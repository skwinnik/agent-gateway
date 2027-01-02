import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { expect, onTestFinished, test, vi } from "vite-plus/test";
import { writePrivate } from "../local";
import { Pool } from "./pool";
import { agentFixture } from "./test-agent";

function fixture(mode = "resume", processes = 2) {
  const f = agentFixture(mode, { processes });
  const tmp = join(realpathSync(f.host.home), "tmp");
  mkdirSync(tmp);
  vi.stubEnv("TMPDIR", tmp);
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  f.start.workspace = "scratch";
  const setups = () =>
    f.trace().filter((r) => ["session/new", "session/resume", "session/load"].includes(r.method));
  return { ...f, tmp, setups };
}

test.each(["resume", "load"])(
  "isolates sessions and keeps files on warm reuse, eviction and %s after restart",
  async (mode) => {
    const { start, host, pool, signal, tmp, setups } = fixture(mode, 1);
    const id = start.owner.conversationId;
    const first = await pool.prepare(start, signal);
    const saved = { ...start, session: first.binding };
    const [setup] = setups();
    expect(dirname(setup.cwd)).toBe(tmp);
    expect(statSync(setup.cwd).mode & 0o777).toBe(0o700);
    expect(readdirSync(setup.cwd)).toEqual([]);
    const file = join(setup.cwd, "test");
    writeFileSync(file, "first");
    pool.release(id);
    expect((await pool.prepare(saved, signal)).live).toBe(first.live);
    pool.release(id);
    const other = crypto.randomUUID();
    await pool.prepare({ ...start, owner: { ...start.owner, conversationId: other } }, signal);
    const second = setups()[1];
    expect(second.cwd).not.toBe(setup.cwd);
    expect(readdirSync(second.cwd)).toEqual([]);
    pool.release(other);
    expect((await pool.prepare(saved, signal)).binding).toEqual(first.binding);
    await pool.close();
    const next = new Pool(host);
    onTestFinished(() => next.close());
    await next.prepare(saved, signal);
    const calls = setups();
    expect(calls.map((r) => r.cwd)).toEqual([setup.cwd, second.cwd, setup.cwd, setup.cwd]);
    for (const call of calls) expect(call.params.cwd).toBe(call.cwd);
    expect(calls[3].method).toBe("session/" + mode);
    expect(readFileSync(file, "utf8")).toBe("first");
  },
);

test("recreates a cleared Scratch directory and reopens the session instead of using a deleted warm cwd", async () => {
  const { pool, start, signal, setups } = fixture();
  const { binding } = await pool.prepare(start, signal);
  const [setup] = setups();
  pool.release(start.owner.conversationId);
  rmSync(setup.cwd, { recursive: true });
  await pool.prepare({ ...start, session: binding }, signal);
  expect(setups()[1]).toMatchObject({
    method: "session/resume",
    cwd: setup.cwd,
    params: { sessionId: binding.sessionId, cwd: setup.cwd },
  });
  expect(readdirSync(setup.cwd)).toEqual([]);
  expect(statSync(setup.cwd).mode & 0o777).toBe(0o700);
});

test.each(["link", "swap", "public", "record", "scope"])(
  "rejects unsafe Scratch %s before starting a process",
  async (mode) => {
    const { pool, start, host, signal, setups, trace } = fixture();
    const { binding } = await pool.prepare(start, signal);
    const [{ cwd }] = setups();
    pool.release(start.owner.conversationId, true);
    const target = join(host.home, "target");
    if (mode === "link" || mode === "swap") {
      renameSync(cwd, target);
      if (mode === "link") symlinkSync(target, cwd);
      else mkdirSync(cwd, { mode: 0o700 });
    } else if (mode === "public") chmodSync(cwd, 0o755);
    else if (mode === "record") {
      const path = join(
        host.dir,
        readdirSync(host.dir).find((file) => file.startsWith("scratch-"))!,
      );
      expect(statSync(path).mode & 0o777).toBe(0o600);
      writePrivate(
        path,
        JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), cwd: target }),
      );
    }
    const owner = { ...start.owner, environmentRevision: mode === "scope" ? 2 : 1 };
    await expect(pool.prepare({ ...start, owner, session: binding }, signal)).rejects.toThrow(
      "workspace_unavailable",
    );
    expect(trace().filter((r) => r.method === "initialize")).toHaveLength(1);
    if (mode === "record") expect(existsSync(target)).toBe(false);
  },
);

test.each(["scratch", "host"])(
  "only removes abandoned or retired Scratch allocations in %s mode",
  async (mode) => {
    const { pool, host, start, signal, setups, tmp, configure } = fixture("auth-new");
    if (mode === "host") start.workspace = tmp;
    await expect(pool.prepare(start, signal)).rejects.toThrow();
    expect(readdirSync(tmp)).toEqual([]);
    configure("missing");
    const { binding } = await pool.prepare(start, signal);
    const { cwd } = setups().at(-1);
    const file = join(cwd, "keep");
    writeFileSync(file, "live");
    pool.release(start.owner.conversationId, true);
    const saved = { ...start, session: binding };
    await expect(pool.prepare(saved, signal)).rejects.toThrow("Session unavailable");
    expect(readFileSync(file, "utf8")).toBe("live");
    const fresh = await pool.prepare(saved, signal, binding.bindingId);
    const replacement = setups().at(-1);
    expect(existsSync(file)).toBe(true);
    fresh.retirePrevious?.();
    expect(existsSync(file)).toBe(mode === "host");
    expect(replacement.cwd === cwd).toBe(mode === "host");
    expect(readdirSync(replacement.cwd)).toEqual(mode === "host" ? ["keep"] : []);
    expect(readdirSync(host.dir).filter((file) => file.startsWith("scratch-"))).toHaveLength(
      mode === "host" ? 0 : 1,
    );
  },
);
