import type { Command } from "commander";
import type { CliServices } from "../container";
import { registerRun } from "./run";
import { registerSetup } from "./setup";
import { registerStatus } from "./status";
import { registerLogs } from "./logs";
import { registerStart } from "./start";
import { registerStop } from "./stop";
import { registerRestart } from "./restart";
import { registerUninstall } from "./uninstall";
import { registerService } from "./service";
import { registerRuntimes } from "./runtimes";

export function registerCommands(program: Command, services: CliServices) {
  registerRun(program, services);
  registerSetup(program, services);
  registerRuntimes(program, services);
  registerStatus(program, services);
  registerLogs(program, services);
  registerStart(program, services);
  registerStop(program, services);
  registerRestart(program, services);
  registerUninstall(program, services);

  // Internal entry point used by launchd and systemd.
  registerService(program, services);
}
