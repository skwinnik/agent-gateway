import { effectiveRuntimeId } from "@agent-gateway/protocol";
import type { Command } from "commander";
import { Diagnostic } from "../connection";
import type { CliServices } from "../container";

export function registerRuntimes(program: Command, services: CliServices) {
  const runtimes = program.command("runtimes").description("Manage runtimes for this account");
  runtimes.action(() => runtimes.outputHelp());
  runtimes
    .command("configure")
    .description("Manage runtimes interactively")
    .action(() => services.daemon.runtimes(["configure"]));
  runtimes
    .command("list")
    .description("List runtimes and their last check results")
    .action(() => services.daemon.runtimes(["list"]));

  function parseId(value: string) {
    if (!effectiveRuntimeId.safeParse(value).success) throw new Diagnostic("Invalid runtime ID.");
    return value;
  }
  runtimes
    .command("check")
    .description("Run an ACP check for one runtime or all configured runtimes")
    .argument("[id]", "Runtime ID", parseId)
    .action((id?: string) => services.daemon.runtimes(id ? ["check", id] : ["check"]));
  runtimes
    .command("remove")
    .description("Remove a runtime and keep its installed software")
    .argument("<id>", "Runtime ID", parseId)
    .action((id: string) => services.daemon.runtimes(["remove", id]));
}
