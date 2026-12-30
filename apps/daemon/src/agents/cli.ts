import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import {
  AgentError,
  agentId,
  selection,
  type AgentCall,
  type Selection,
  type Check,
} from "@agent-gateway/protocol";
import { Diagnostic } from "../connection";
import type { Host } from "../local";
import { localCall } from "./socket";

export const agentsHelp = "agent-gateway-daemon agents configure | list | check [id] | remove <id>";
type Print = (message: string) => void;
type Ask = (prompt: string, secret?: boolean) => Promise<string>;

function terminal(signal: AbortSignal) {
  if (!process.stdin.isTTY || !process.stdout.isTTY)
    throw new Diagnostic("agents configure requires a terminal.");
  let muted = false;
  const output = new Writable({
    write(chunk, _, next) {
      if (!muted) process.stdout.write(chunk);
      next();
    },
  });
  const rl = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 });
  const controller = new AbortController();
  const stop = () => controller.abort();
  rl.on("SIGINT", stop);
  rl.on("close", stop);
  const ask: Ask = async (prompt, secret = false) => {
    if (secret) {
      process.stdout.write(prompt);
      muted = true;
    }
    try {
      return await rl.question(secret ? "" : prompt, {
        signal: AbortSignal.any([signal, controller.signal]),
      });
    } catch {
      throw new AgentError("cancelled");
    } finally {
      muted = false;
      if (secret) process.stdout.write("\n");
    }
  };
  return { ask, close: () => rl.close() };
}

function success(id: string, check: Check) {
  return [
    id,
    "ACP v1 compatible",
    check.name,
    check.version,
    ...check.capabilities,
    "(provider access unchecked)",
  ]
    .filter(Boolean)
    .join(" ");
}

async function choose(call: AgentCall, ask: Ask, print: Print) {
  let kind = await ask("1 Detected, 2 ACP Registry, 3 Custom (blank cancels): ");
  while (kind === "1") {
    const { candidates, hints } = await call("agents.discover", {});
    candidates.forEach((c, i) => print([i + 1, c.command, ...c.args].join(" ")));
    for (const hint of hints)
      print(hint.base + " needs the " + hint.registryId + " adapter from the ACP Registry.");
    const answer = await ask("Number, r to rescan, a for ACP Registry or blank to cancel: ");
    if (answer === "r") continue;
    if (answer === "a") {
      kind = "2";
      break;
    }
    const choice = candidates[Number(answer) - 1];
    if (!choice) return;
    const { id, fingerprint, command, args } = choice;
    return {
      input: { kind: "detected", id, fingerprint },
      description: ["Detected", command, ...args].join(" "),
    };
  }
  if (kind === "2") {
    const { choices } = await call("agents.registry", {});
    const options = choices.map((c) =>
      [
        c.name,
        c.registryId,
        c.version,
        c.distribution,
        c.reference,
        c.target,
        c.distribution === "binary" ? (c.sha256 ?? "No SHA-256 digest") : "",
        c.reason,
      ]
        .filter(Boolean)
        .join(" "),
    );
    options.forEach((option, i) => print(i + 1 + " " + option));
    const index = Number(await ask("Distribution number or blank to cancel: ")) - 1;
    const choice = choices[index];
    if (!choice) return;
    if (choice.reason) throw new AgentError("unsupported_distribution");
    const { registryId, version, distribution, fingerprint } = choice;
    return {
      input: { kind: "registry", registryId, version, distribution, fingerprint },
      description: "Download or run through cache: " + options[index],
    };
  }
  if (kind !== "3") return;
  const command = await ask("Executable: ");
  const args: string[] = [];
  const env: Record<string, string> = Object.create(null);
  while ((await ask("Add an argument? [y/N] ")) === "y") args.push(await ask("Literal argument: "));
  for (;;) {
    const key = await ask("Environment name (blank to finish): ");
    if (!key) break;
    if (Object.hasOwn(env, key)) throw new AgentError("invalid_request");
    env[key] = await ask("Value (hidden): ", true);
  }
  return {
    input: { kind: "custom", command, args, env },
    description:
      "Custom " +
      JSON.stringify([command, ...args]) +
      " Environment keys: " +
      JSON.stringify(Object.keys(env)),
  };
}

export async function configureAgent(
  call: AgentCall,
  ask: Ask,
  print: Print,
  finishReview?: () => void,
) {
  const { agents, revision } = await call("agents.list", {});
  print("Configured IDs: " + (agents.map((a) => a.agentId).join(", ") || "none"));
  const id = await ask("Agent ID (blank cancels): ");
  if (!id) return;
  if (!agentId.safeParse(id).success) throw new AgentError("invalid_request");
  const replace = agents.some((a) => a.agentId === id);
  const option = await choose(call, ask, print);
  if (!option) return;
  const choice = selection.safeParse(option.input);
  if (!choice.success) throw new AgentError("invalid_request");
  const selected: Selection = choice.data;
  print(id + " • " + option.description);
  if (replace) print("This replaces all settings for " + id + ".");
  const label = replace ? "Replace and check" : "Add and check";
  if ((await ask(label + " executes software as this account. Continue? [y/N] ")) !== "y") return;
  finishReview?.();
  const result = await call(replace ? "agents.replace" : "agents.add", {
    agentId: id,
    revision,
    selection: selected,
  });
  print(success(id, result.check));
}

export async function commands(call: AgentCall, args: string[], print: Print) {
  const [action, id] = args;
  if (args.length > 2 || (id !== undefined && !agentId.safeParse(id).success))
    throw new Diagnostic(agentsHelp);
  if (action === "list" && !id) {
    const { agents } = await call("agents.list", {});
    if (!agents.length) print("No agents configured.");
    for (const a of agents)
      print(
        [
          a.agentId,
          "configured",
          a.command,
          a.source?.registryId,
          a.source?.version,
          a.source?.distribution,
        ]
          .filter(Boolean)
          .join(" "),
      );
    return;
  }
  if (action === "remove" && id) {
    const { revision } = await call("agents.list", {});
    await call("agents.remove", { agentId: id, revision });
    print("Removed profile " + id + ". Installed software retained.");
    return;
  }
  if (action !== "check") throw new Diagnostic(agentsHelp);
  const ids = id ? [id] : (await call("agents.list", {})).agents.map((a) => a.agentId);
  if (!ids.length) throw new Diagnostic("No agents configured. Run agents configure.");
  let failed = false;
  for (const agentId of ids) {
    try {
      print(success(agentId, (await call("agents.check", { agentId })).check));
    } catch (error) {
      if (!(error instanceof AgentError) || error.code === "cancelled") throw error;
      failed = true;
      print(agentId + " " + error.code + " " + error.message);
    }
  }
  if (failed) throw new Diagnostic("One or more checks failed.");
}

export async function agentsCLI(host: Host, args: string[], signal: AbortSignal) {
  if (args[0] === "--help" || !args.length) return console.log(agentsHelp);
  let previous = "";
  const call = localCall(host, signal, (mode) => {
    if (mode !== previous)
      console.log("Execution context: " + host.name + " • " + host.home + " • " + mode);
    previous = mode;
  });
  if (args[0] !== "configure" || args.length !== 1) return commands(call, args, console.log);
  const input = terminal(signal);
  try {
    await configureAgent(call, input.ask, console.log, input.close);
  } finally {
    input.close();
  }
}
