#!/usr/bin/env node
import { agentsCLI, agentsHelp } from "./agents/cli";
import { AgentError, daemonId } from "@agent-gateway/protocol";
import { version } from "../package.json";
import { account } from "./local";
import { controls, control } from "./control";
import { launch } from "./launch";
import { setup } from "./setup";
import { Diagnostic, diagnostic } from "./connection";

async function main() {
  const [action, ...args] = process.argv.slice(2);
  if (action === "--version") return console.log(version);
  if (!action || action === "--help")
    return console.log(
      "agent-gateway-daemon run|setup [--url <wss-url> --token <token>] [--header 'Name: value']...\nagent-gateway-daemon " +
        controls.join("|") +
        "\n" +
        agentsHelp,
    );
  const command = controls.find((name) => name === action);
  if (command && args.length === 0) return console.log(await control(account(), command));
  if (action === "setup") {
    const id = await setup(account(), args, import.meta.filename, new AbortController().signal);
    console.log("Service online", id);
    return;
  }
  const service = action === "service" && args.length === 1 && daemonId.safeParse(args[0]).success;
  if (action !== "run" && action !== "agents" && !service)
    throw new Diagnostic("Unknown command. See --help.");
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  try {
    if (action === "agents") return await agentsCLI(account(), args, controller.signal);
    await launch(account(), args, controller.signal, service ? args[0] : undefined);
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}

try {
  await main();
} catch (error) {
  console.error(error instanceof AgentError ? error.code + " " + error.message : diagnostic(error));
  process.exitCode = 1;
}
