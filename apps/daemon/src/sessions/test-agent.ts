import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { onTestFinished } from "vite-plus/test";
import {
  DebugAssembly,
  type DebugRecord,
  sessionLimits,
  type StartTurn,
} from "@agent-gateway/protocol";
import { writePrivate } from "../local";
import { testHost } from "../runtimes/test-host";
import { Observers } from "./debug";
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
  const observers = new Observers(() => start.owner);
  const watch = (owner = start.owner) => {
    const { turnId: _turnId, ...binding } = owner;
    const scope = { ...binding, subscriptionId: crypto.randomUUID() };
    const records: DebugRecord[] = [];
    const assembly = new DebugAssembly(scope, () => {
      throw Error("unexpected gap");
    });
    observers.receive(
      {
        jsonrpc: "2.0",
        method: "debug.subscribe",
        params: { ...scope, boundary: crypto.randomUUID() },
      },
      (frame) => {
        if (frame.method === "debug.event") {
          const record = assembly.push(frame.params);
          if (record) records.push(record);
        }
        return true;
      },
    );
    return records;
  };
  const pool = new Pool(host, { ...sessionLimits, ...limits }, observers);
  onTestFinished(() => {
    observers.clear();
    return pool.close();
  });
  const trace = () =>
    existsSync(TRACE)
      ? readFileSync(TRACE, "utf8")
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line))
      : [];
  return {
    pool,
    host,
    start,
    trace,
    watch,
    observers,
    configure,
    signal: new AbortController().signal,
  };
}
