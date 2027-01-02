#!/usr/bin/env node
import { RuntimeError } from "@agent-gateway/protocol";
import { diagnostic } from "./connection";
import { runCli } from "./cli";
import { runAdapter, adapterMode } from "./sessions/adapter";

try {
  if (process.argv.length === 3 && process.argv[2] === adapterMode) await runAdapter();
  else await runCli();
} catch (error) {
  console.error(
    error instanceof RuntimeError ? error.code + " " + error.message : diagnostic(error),
  );
  process.exitCode = 1;
}
