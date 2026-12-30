import type { Command } from "commander";
import type { CliServices } from "../container";

export function registerStop(program: Command, services: CliServices) {
  program
    .command("stop")
    .description("Stop the installed service")
    .action(async () => {
      console.log(await services.daemon.control("stop"));
    });
}
