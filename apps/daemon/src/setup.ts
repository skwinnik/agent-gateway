import { randomUUID } from "node:crypto";
import { accessSync, constants } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { Diagnostic } from "./connection";
import { configure } from "./enroll";
import { lock, preflight, storage, type Host, type LaunchOptions } from "./local";
import { manager, type Manager } from "./service";
import { stage, currentDistribution } from "./stage";
import { inspect } from "./status";
import { checkService } from "./system";

type SetupOptions = {
  service?: Manager;
  check?: () => void;
  ca?: Buffer;
  timeout?: number;
};

export async function setup(
  host: Host,
  options: LaunchOptions,
  source: string,
  signal: AbortSignal,
  {
    service = manager(host),
    check = () => checkService(host),
    ca,
    timeout = 30_000,
  }: SetupOptions = {},
) {
  storage(host);
  const unlock = lock(host, "command");
  let release: (() => void) | undefined;
  try {
    const previous = await inspect(host);
    if (previous?.mode === "run") throw new Diagnostic("Stop the foreground daemon before setup.");
    if (!previous) release = lock(host, "daemon");
    const launch = preflight(host, "setup", options, () => {
      accessSync(source, constants.R_OK);
      check();
    });
    const running = service.running();
    if (previous && !running) throw new Diagnostic("Conflicting local daemon. Check status.");
    if (
      previous?.state === "online" &&
      previous.daemonId === launch.saved?.daemonId &&
      service.installed() &&
      !launch.token &&
      launch.headers === launch.saved.headers &&
      currentDistribution(host, source, previous.installation)
    )
      return previous.daemonId;

    const config = await configure(host, launch, signal, ca);
    const installation = randomUUID();
    try {
      stage(host, source, installation);
      if (running || (host.platform === "linux" && service.installed())) await service.stop();
      service.install(installation);
      release?.();
      release = undefined;
      service.start();
    } catch {
      throw new Diagnostic(
        "Credentials saved. Check service permissions and retry setup without a token.",
      );
    }
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const live = await inspect(host);
      if (
        live?.mode === "service" &&
        live.daemonId === config.daemonId &&
        live.installation === installation
      ) {
        if (live.state === "online" && service.running()) return config.daemonId;
        if (live.state === "action-required")
          throw new Diagnostic(
            "Installed service needs replacement credentials. Check status and logs.",
          );
      }
      await delay(Math.min(200, Math.max(0, deadline - Date.now())), undefined, { signal });
    }
    throw new Diagnostic("Service installed, registration timed out. Check status and logs.");
  } finally {
    release?.();
    unlock();
  }
}
