import { agentId } from "@agent-gateway/protocol";
import type { Command } from "commander";
import { Diagnostic } from "../connection";
import type { CliServices } from "../container";

export function registerAgents(program: Command, services: CliServices) {
  const agents = program.command("agents").description("Manage ACP agents for this account");
  agents.action(() => agents.outputHelp());
  agents
    .command("configure")
    .description("Manage agent profiles interactively")
    .action(() => services.daemon.agents(["configure"]));
  agents
    .command("list")
    .description("List profiles and their last check results")
    .action(() => services.daemon.agents(["list"]));

  function parseId(value: string) {
    if (!agentId.safeParse(value).success) throw new Diagnostic("Invalid agent ID.");
    return value;
  }
  agents
    .command("check")
    .description("Run an ACP check for one agent or all configured agents")
    .argument("[id]", "Agent ID", parseId)
    .action((id?: string) => services.daemon.agents(id ? ["check", id] : ["check"]));
  agents
    .command("remove")
    .description("Remove a profile and keep its installed software")
    .argument("<id>", "Agent ID", parseId)
    .action((id: string) => services.daemon.agents(["remove", id]));
}
