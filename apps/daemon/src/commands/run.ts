import type { Command } from "commander";
import type { CliServices } from "../container";
import { addLaunchOptions } from "../launch-options";
import type { LaunchOptions } from "../local";

export function registerRun(program: Command, services: CliServices) {
  addLaunchOptions(program.command("run"))
    .description("Connect to the gateway in the foreground")
    .action((options: LaunchOptions) => services.daemon.run(options));
}
