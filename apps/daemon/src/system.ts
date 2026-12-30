import { spawnSync } from "node:child_process";
import type { Host } from "./local";
import { Diagnostic } from "./connection";

export const systemPath = "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin";
export type Execute = (file: string, args: string[], input?: string) => boolean;
export const execute: Execute = (file, args, input) => {
  const prompt = file === "/usr/bin/sudo" && args[0] === "-v";
  const result = spawnSync(file, args, {
    env: { PATH: systemPath },
    input,
    stdio: prompt ? "inherit" : [input ? "pipe" : "ignore", "ignore", "ignore"],
  });
  return result.status === 0;
};

export function checkService(host: Host, run: Execute = execute) {
  if (host.platform === "darwin") {
    if (!run("/bin/launchctl", ["print", "gui/" + host.uid]))
      throw new Diagnostic(
        "Sign in to the macOS desktop with this account or use run in the foreground.",
      );
    return;
  }
  if (!run("/usr/bin/systemctl", ["show", "--property=Version"]))
    throw new Diagnostic("Requires a working systemd system manager.");
  if (!run("/usr/bin/sudo", ["-v"]))
    throw new Diagnostic("Service administration requires sudo access.");
}
