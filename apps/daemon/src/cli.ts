import { Command, CommanderError } from "commander";
import { version } from "../package.json";
import { Diagnostic } from "./connection";
import { registerCommands } from "./commands";
import { createCliContainer } from "./container";

export async function runCli(argv = process.argv.slice(2), container = createCliContainer()) {
  try {
    const program = new Command("agent-gateway-daemon")
      .description("Connect this host to Agent Gateway")
      .version(version)
      .addHelpText(
        "after",
        "\nFirst connection:\n  agent-gateway-daemon run|setup --url <wss-url> --token <token> [--header 'Name: value']...",
      )
      .enablePositionalOptions()
      .exitOverride()
      // Commander diagnostics can include raw arguments, including credentials.
      .configureOutput({ writeErr: () => {} });

    registerCommands(program, container.cradle);
    if (!argv.length) return program.outputHelp();
    await program.parseAsync(argv, { from: "user" });
  } catch (error) {
    if (!(error instanceof CommanderError)) throw error;
    if (error.exitCode !== 0) throw new Diagnostic("Invalid arguments. See --help.");
  } finally {
    await container.dispose();
  }
}
