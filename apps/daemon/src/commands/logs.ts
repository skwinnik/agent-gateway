import type { Command } from "commander";
import type { CliServices } from "../container";

export function registerLogs(program: Command, services: CliServices) {
  program
    .command("logs")
    .description("Show local daemon logs")
    .action(async () => {
      console.log(await services.daemon.control("logs"));
    });
}
