import type { Command } from "commander";
import type { CliServices } from "../container";

export function registerStart(program: Command, services: CliServices) {
  program
    .command("start")
    .description("Start the installed service")
    .action(async () => {
      console.log(await services.daemon.control("start"));
    });
}
