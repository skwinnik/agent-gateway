import type { Command } from "commander";
import type { CliServices } from "../container";
import { validateInstallationId } from "../service";

export function registerService(program: Command, services: CliServices) {
  program.command("service <installation>", { hidden: true }).action((installation: string) => {
    validateInstallationId(installation);
    return services.daemon.run({}, installation);
  });
}
