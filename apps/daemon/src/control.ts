import { readFileSync, rmSync } from "node:fs";
import { Diagnostic } from "./connection";
import { lock, privatePath, storage, type Host } from "./local";
import { manager, type Manager } from "./service";
import { inspect } from "./status";
import { checkService } from "./system";

export type Control = "status" | "logs" | "start" | "stop" | "restart" | "uninstall";

export async function control(
  host: Host,
  action: Control,
  service: Manager = manager(host),
  check = () => checkService(host),
) {
  storage(host);
  if (action === "logs") {
    return privatePath(host, host.log)
      ? readFileSync(host.log, "utf8").trimEnd()
      : "No local logs.";
  }
  if (action === "status") {
    const state = !service.installed() ? "absent" : service.running() ? "running" : "stopped";
    return JSON.stringify({ service: state, process: (await inspect(host)) ?? null });
  }
  const unlock = lock(host, "command");
  try {
    if (!service.installed()) throw new Diagnostic("No installed service. Run setup first.");
    const live = await inspect(host);
    if (live?.mode === "run" && (action === "start" || action === "restart"))
      throw new Diagnostic("Stop the foreground daemon first.");
    if (host.platform === "linux" || action === "start" || action === "restart") check();
    const running = service.running();
    // systemd may be waiting to restart a failed process even when is-active is false.
    if (action !== "start" && (running || host.platform === "linux")) await service.stop();
    if (action === "uninstall") {
      service.remove();
      rmSync(host.entry, { force: true });
      rmSync(host.releases, { recursive: true, force: true });
      return (
        "Service removed. Retained configuration and logs at " +
        host.config +
        " and " +
        host.log +
        ". Revoke access separately on the gateway."
      );
    }
    if (action === "stop") return "Service stopped.";
    if (!running || action === "restart") service.start();
    return "Service started. Use status to check registration.";
  } finally {
    unlock();
  }
}
