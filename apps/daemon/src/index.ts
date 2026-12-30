#!/usr/bin/env node
import { diagnostic } from "./connection";
import { runCli } from "./cli";

try {
  await runCli();
} catch (error) {
  console.error(diagnostic(error));
  process.exitCode = 1;
}
