import { createHostObservation } from "./host-observation.ts";
import type { HostObservation } from "./host-observation.ts";
import type { ExecutionOwner, TunnelAttempt, TunnelFailure } from "./tunnel-types.ts";

export type HostLifecycle = Readonly<{ stop(): Promise<void> }>;
export type HostLifecycleOptions = Readonly<{
  attempt: TunnelAttempt;
  report(record: string): void;
  execution?: ExecutionOwner;
  observation?: HostObservation;
  random?: () => number;
}>;

export function createHostLifecycle(options: HostLifecycleOptions): HostLifecycle {
  const observation = options.observation ?? createHostObservation();
  const execution = options.execution?.start(observation);
  let stopping = false;
  let generation = 0;
  let failures = 0;
  let controller: AbortController | undefined;
  let running: Promise<void> = Promise.resolve();
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let stopPromise: Promise<void> | undefined;
  let lastRecord = "";
  const report = (record: string): void => {
    if (lastRecord === record) return;
    lastRecord = record;
    options.report(record);
  };
  function begin(): void {
    if (stopping) return;
    retryTimer = undefined;
    const current = ++generation;
    const abort = new AbortController();
    controller = abort;
    let readySince: number | undefined;
    let ended = false;
    let delay = 0;
    const active = (): boolean => !stopping && current === generation;
    const failed = (failure: TunnelFailure): void => {
      if (!active() || ended) return;
      ended = true;
      if (readySince !== undefined && Date.now() - readySince >= 60_000) failures = 0;
      if (!failure.retry)
        report(
          `tunnel paused reason=${failure.reason}; operator correction and explicit restart required`,
        );
      else {
        const ceiling = Math.min(30_000, 1000 * 2 ** Math.min(failures++, 5));
        const sample = (options.random ?? Math.random)();
        const jitter = Number.isFinite(sample) ? Math.min(1, Math.max(0, sample)) : 0.5;
        delay = Math.round(ceiling * (0.5 + jitter / 2));
        report(`tunnel retrying reason=${failure.reason} delay-ms=${delay}`);
      }
    };
    report("tunnel connecting");
    running = (async () => {
      let result: TunnelFailure;
      try {
        result = await options.attempt(
          abort.signal,
          {
            phase(phase) {
              if (!active() || ended) return;
              if (phase === "ready") readySince = Date.now();
              if (phase === "closing" && readySince !== undefined) {
                if (Date.now() - readySince >= 60_000) failures = 0;
                readySince = undefined;
              }
              report(`tunnel ${phase}`);
            },
            failed,
          },
          observation,
        );
      } catch {
        result = { retry: false, reason: "configuration" };
      }
      if (!active()) return;
      failed(result);
      controller = undefined;
      if (!result.retry) return;
      retryTimer = setTimeout(begin, delay);
    })();
  }
  begin();
  return {
    stop() {
      if (stopPromise) return stopPromise;
      stopping = true;
      generation++;
      report("tunnel stopping");
      clearTimeout(retryTimer);
      controller?.abort();
      stopPromise = (async () => {
        await running;
        try {
          if (execution) {
            await new Promise<void>((resolve) => {
              let settled = false;
              const finish = (force: boolean): void => {
                if (settled) return;
                settled = true;
                clearTimeout(deadline);
                try {
                  if (force) execution.terminate();
                } catch {
                  /* Owner cleanup is best effort after its hard deadline. */
                } finally {
                  resolve();
                }
              };
              const deadline = setTimeout(() => finish(true), 2000);
              try {
                void execution.close().then(
                  () => finish(false),
                  () => finish(true),
                );
              } catch {
                finish(true);
              }
            });
          }
        } finally {
          observation.close();
          report("tunnel stopped");
        }
      })();
      return stopPromise;
    },
  };
}
