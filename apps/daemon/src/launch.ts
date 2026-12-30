import { publishRuntimes } from "./runtimes/socket";
import { configure } from "./enroll";
import { lock, preflight, readConfig, storage, type Host, type LaunchOptions } from "./local";
import { Diagnostic } from "./connection";
import { runDaemon, type Config } from "./daemon-loop";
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
  let releaseDaemon: (() => void) | undefined;
  let live: Awaited<ReturnType<typeof publish>> | undefined;
  let closeRuntimes: Awaited<ReturnType<typeof publishRuntimes>> | undefined;
  try {
    releaseDaemon = lock(host, "daemon");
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
    closeRuntimes = await publishRuntimes(host, mode, signal);
    releaseCommand?.();
    releaseCommand = undefined;
    await runDaemon(config, mode, signal, live.report, { ca, host });
  } finally {
    await closeRuntimes?.();
    live?.close();
    releaseDaemon?.();
    releaseCommand?.();
  }
}
