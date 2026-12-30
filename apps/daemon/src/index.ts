#!/usr/bin/env node
import { RuntimeError } from "@agent-gateway/protocol";
import { diagnostic } from "./connection";
import { runCli } from "./cli";

try {
  await runCli();
} catch (error) {
  console.error(
    error instanceof RuntimeError ? error.code + " " + error.message : diagnostic(error),
  );
  process.exitCode = 1;
}
