import { createHostLifecycle } from "../../apps/agent-host/src/tunnel-supervisor.ts";
import { runTunnelConnection } from "../../apps/agent-host/src/tunnel-connection.ts";
import { loadProxyHeaderConfig } from "../../apps/agent-host/src/proxy-headers.ts";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import type { ExecutionOwner, TunnelAttempt } from "../../apps/agent-host/src/tunnel-types.ts";
import { record } from "./host-tunnel-process.ts";
import type { ObservationPublisher } from "./host-observation-job.ts";
import { publishOwnedJob } from "./host-observation-job.ts";
import { runCopyChild } from "../../packages/process-storage/src/copy-child.ts";
import { runDnsChild } from "../../packages/gateway-probes/src/dns-child.ts";

type ExecutionSource =
  Parameters<ExecutionOwner["start"]> extends [infer Source] ? Source : unknown;
type AttemptSource =
  Parameters<TunnelAttempt> extends [unknown, unknown, infer Source] ? Source : unknown;
function publisher(value: unknown): value is ObservationPublisher {
  return (
    record(value) &&
    [value.setRoot, value.addSession, value.dispatch, value.patchSummary, value.snapshot].every(
      (member) => typeof member === "function",
    )
  );
}
// Copied bundles re-execute their own entry for storage inspection and DNS.
// Dispatch before normal fixture arguments or process-owned work are started.
if (process.env.AGENT_GATEWAY_COPY_CHILD === "1") runCopyChild();
else if (process.env.AGENT_GATEWAY_LOOKUP_CHILD === "1") runDnsChild();
else startOwnedJob();

function startOwnedJob(): void {
  const stateDir = process.argv[2];
  if (!stateDir) throw new Error("Missing fixture state");
  const jobId = randomUUID();
  let starts = 0;
  let progress = 0;
  let completions = 0;
  let closes = 0;
  let pending: (() => number) | undefined;
  // IPC is a separate, observation-only local channel. No tunnel frame controls work.
  const observe = (): void => {
    // hrtime uses the machine monotonic clock, shared with the parent process.
    // Capture generation time, not IPC arrival time, after reading actual source state.
    const pendingCount = pending?.();
    const observedAt = process.hrtime.bigint().toString();
    process.send?.({
      jobId,
      starts,
      progress,
      completions,
      closes,
      pending: pendingCount,
      observedAt,
    });
  };
  const host = createHostLifecycle({
    report(record) {
      process.stderr.write(`${record}\n`);
    },
    attempt(signal, events, source?: AttemptSource) {
      const options = {
        stateDir,
        origin: "https://agent.example.test",
        proxyConfig: loadProxyHeaderConfig(),
        observation: source,
      };
      return runTunnelConnection(options, signal, events);
    },
    execution: {
      start(source?: ExecutionSource) {
        assert.ok(
          publisher(source),
          "Production lifecycle must supply the process-owned observation source",
        );
        const mode = process.argv[3] ?? "compact";
        assert.ok(
          mode === "compact" ||
            mode === "unknown" ||
            mode === "missing" ||
            mode === "capacity" ||
            mode === "large",
        );
        const publication = publishOwnedJob(source, mode);
        pending = () => publication.pending();
        starts++;
        observe();
        // A finite deterministic job starts only when the production lifecycle owns it.
        // Twelve seconds (24 for capacity) leaves time for failures; peers cannot order completion.
        const timer = setInterval(
          () => {
            progress++;
            publication.tick(progress);
            if (progress === 600) {
              completions++;
              clearInterval(timer);
            }
            observe();
          },
          mode === "capacity" || mode === "large" ? 40 : 20,
        );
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
}
