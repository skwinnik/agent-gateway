import type { Command } from "commander";
import { Diagnostic } from "./connection";

export function addLaunchOptions(command: Command) {
  return command
    .option("--url <url>", "Gateway WSS URL", singleValue("--url"))
    .option("--token <token>", "Single-use enrollment token", singleValue("--token"))
    .option("--header <field>", "Proxy header, repeatable", append);
}

function singleValue(flag: string) {
  return (value: string, previous?: string) => {
    if (previous !== undefined) throw new Diagnostic(`Duplicate ${flag}.`);
    return value;
  };
}

function append(value: string, previous: string[] = []) {
  return [...previous, value];
}
