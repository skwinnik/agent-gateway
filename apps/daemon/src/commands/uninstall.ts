import type { Command } from "commander";
import type { CliServices } from "../container";

export function registerUninstall(program: Command, services: CliServices) {
  program
    .command("uninstall")
    .description("Remove the service and keep local configuration and logs")
    .action(async () => {
      console.log(await services.daemon.control("uninstall"));
    });
}
