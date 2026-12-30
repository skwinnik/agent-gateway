import type { Command } from "commander";
import type { CliServices } from "../container";

export function registerStatus(program: Command, services: CliServices) {
  program
    .command("status")
    .description("Show service and connection status")
    .action(async () => {
      console.log(await services.daemon.control("status"));
    });
}
