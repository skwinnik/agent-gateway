import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { onTestFinished } from "vite-plus/test";
import { sessionLimits, type StartTurn } from "@agent-gateway/protocol";
import { writePrivate } from "../local";
import { testHost } from "../runtimes/test-host";
import { Pool } from "./pool";
export function agentFixture(MODE = "full", limits: Partial<typeof sessionLimits> = {}) {
  const host = testHost(true),
    TRACE = join(host.home, "log");
  const def = {
    command: process.execPath,
    args: [join(import.meta.dirname, "fixture.ts")],
    env: { MODE, TRACE },
  };
  const configure = (name = MODE) =>
    writePrivate(
      host.runtimes,
      JSON.stringify({ runtimes: { local: { ...def, env: { MODE: name, TRACE } } } }),
    );
  configure();
  const start: StartTurn = {
    owner: {
      daemonId: crypto.randomUUID(),
      generation: 1,
      instanceId: crypto.randomUUID(),
      turnId: crypto.randomUUID(),
      conversationId: crypto.randomUUID(),
      environmentRevision: 1,
    },
    runtimeId: "local",
    workspace: host.home,
    text: "test",
    session: null,
    deadline: Date.now() + sessionLimits.turn,
  };
  const pool = new Pool(host, { ...sessionLimits, ...limits });
  onTestFinished(() => pool.close());
  const trace = () =>
    existsSync(TRACE)
      ? readFileSync(TRACE, "utf8")
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line))
      : [];
  return { pool, host, start, trace, configure, signal: new AbortController().signal };
}
