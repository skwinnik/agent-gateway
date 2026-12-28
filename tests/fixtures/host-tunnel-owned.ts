import { createHostLifecycle } from "../../apps/agent-host/src/tunnel-supervisor.ts";
import { runTunnelConnection } from "../../apps/agent-host/src/tunnel-connection.ts";
import { loadProxyHeaderConfig } from "../../apps/agent-host/src/proxy-headers.ts";
import { randomUUID } from "node:crypto";

const stateDir = process.argv[2];
if (!stateDir) throw new Error("Missing fixture state");
const jobId = randomUUID();
let starts = 0;
let progress = 0;
let completions = 0;
let closes = 0;
// IPC is a separate, observation-only local channel. No tunnel frame controls work.
const observe = (): void => {
  process.send?.({ jobId, starts, progress, completions, closes });
};
const host = createHostLifecycle({
  report(record) {
    process.stderr.write(`${record}\n`);
  },
  attempt: (signal, events) =>
    runTunnelConnection(
      {
        stateDir,
        origin: "https://agent.example.test",
        proxyConfig: loadProxyHeaderConfig(),
      },
      signal,
      events,
    ),
  execution: {
    start() {
      starts++;
      observe();
      // A finite deterministic job starts only when the production lifecycle owns it.
      // Twelve seconds leaves time for failures; completion cannot be ordered by a peer.
      const timer = setInterval(() => {
        progress++;
        if (progress === 600) {
          completions++;
          clearInterval(timer);
        }
        observe();
      }, 20);
      return {
        terminate() {
          clearInterval(timer);
          throw new Error("Unexpected forced execution termination");
        },
        async close() {
          closes++;
          clearInterval(timer);
          observe();
        },
      };
    },
  },
});
const alive = setInterval(() => {}, 60000);
let stopping = false;
async function stop(): Promise<void> {
  if (stopping) return;
  stopping = true;
  await host.stop();
  clearInterval(alive);
  process.disconnect?.();
}
process.once("SIGINT", () => {
  void stop();
});
process.once("SIGTERM", () => {
  void stop();
});
process.once("disconnect", () => {
  void stop();
});
