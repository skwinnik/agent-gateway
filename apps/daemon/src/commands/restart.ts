import type { Command } from "commander";
import type { CliServices } from "../container";

export function registerRestart(program: Command, services: CliServices) {
  program
    .command("restart")
    .description("Restart the installed service")
    .action(async () => {
      console.log(await services.daemon.control("restart"));
    });
}
