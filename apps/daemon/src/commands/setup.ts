import type { Command } from "commander";
import type { CliServices } from "../container";
import { addLaunchOptions } from "../launch-options";
import type { LaunchOptions } from "../local";

export function registerSetup(program: Command, services: CliServices) {
  addLaunchOptions(program.command("setup"))
    .description("Install the background service and wait for it to connect")
    .action(async (options: LaunchOptions) => {
      const id = await services.daemon.setup(options);
      console.log("Service online", id);
    });
}
