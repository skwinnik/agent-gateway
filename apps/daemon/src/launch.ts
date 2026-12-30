import { publishAgents } from "./agents/socket";
import { configure } from "./enroll";
import { lock, preflight, readConfig, storage, type Host, type LaunchOptions } from "./local";
import { Diagnostic } from "./connection";
import { runtime, type Config } from "./runtime";
import { publish } from "./status";

export async function launch(
  host: Host,
  options: LaunchOptions,
  signal: AbortSignal,
  installation?: string,
  ca?: Buffer,
) {
  storage(host);
  const mode = installation ? "service" : "run";
  let releaseCommand = installation ? undefined : lock(host, "command");
  let releaseRuntime: (() => void) | undefined;
  let live: Awaited<ReturnType<typeof publish>> | undefined;
  let closeAgents: Awaited<ReturnType<typeof publishAgents>> | undefined;
  try {
    releaseRuntime = lock(host, "runtime");
    let config: Config | undefined;
    if (installation) config = readConfig(host);
    else
      config = await configure(
        host,
        preflight(host, "run", options, () => {}),
        signal,
        ca,
      );
    if (!config) throw new Diagnostic("Missing service configuration. Run setup.");
    live = await publish(
      host,
      { mode, daemonId: config.daemonId, state: "connecting" },
      installation,
    );
    closeAgents = await publishAgents(host, mode, signal);
    releaseCommand?.();
    releaseCommand = undefined;
    await runtime(config, mode, signal, live.report, { ca, host });
  } finally {
    await closeAgents?.();
    live?.close();
    releaseRuntime?.();
    releaseCommand?.();
  }
}
