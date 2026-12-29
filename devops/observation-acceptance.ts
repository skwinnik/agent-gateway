import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  artifactWorkspace,
  checkAcceptedContext,
  digest,
  regularFile,
  verifySourceLinks,
} from "./observation-artifacts.ts";
import type { ArtifactWorkspace } from "./observation-artifacts.ts";
import {
  observationGroups,
  parseObservationInput,
  verifyObservationReport,
} from "./observation-contract.ts";
import type { ObservationInput } from "./observation-contract.ts";
import { observationEnvironment, runObservationProcess } from "./observation-process.ts";
import type { ObservationCommand } from "./observation-process.ts";

function sourceDigests(): Record<string, string> {
  const files = [
    "AGENTS.md",
    "openspec/config.yaml",
    "package.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "vite.config.ts",
    "tsconfig.node.json",
    "tsconfig.browser.json",
    "tsconfig.base.json",
  ];
  const visit = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (["node_modules", "dist", ".git"].includes(entry.name)) continue;
      const path = join(directory, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile()) files.push(path);
    }
  };
  for (const directory of [
    "apps/gateway",
    "apps/agent-host",
    "packages/gateway-probes",
    "packages/process-storage",
    "packages/admin-ui",
    "tests/fixtures",
    "devops",
  ])
    visit(directory);
  return Object.fromEntries(files.sort().map((file) => [file, digest(file)]));
}
function runnerInput(input: ObservationInput): Record<string, unknown> {
  const { mode: _mode, ...value } = input;
  return value;
}
export async function runObservationAcceptance(
  mode: string,
  raw: unknown,
  run: (command: ObservationCommand) => Promise<void> = runObservationProcess,
  signal?: AbortSignal,
): Promise<void> {
  const input = parseObservationInput(mode, raw);
  assert.match(process.versions.node, /^24\./, "Node 24 required");
  const revision = execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
    timeout: 5000,
  }).trim();
  assert.equal(input.revision, revision, "Independent checkout revision must match the candidate");
  assert.equal(process.env.STORAGE_BUNDLES, undefined, "Explicit matrix mode required");
  if (input.mode === "source") verifySourceLinks();
  if (input.mode === "accepted") checkAcceptedContext(input.gateway, revision);
  const before = sourceDigests();
  mkdirSync(input.reportDirectory, { mode: 0o700 });
  assert.equal(
    realpathSync(input.reportDirectory),
    input.reportDirectory,
    "Real private report directory required",
  );
  const directory = mkdtempSync(join(tmpdir(), "observation-run-"));
  let workspace: ArtifactWorkspace | undefined;
  let selected = input;
  let resources: { path: string; sha256: string } | undefined;
  let success = false;
  const commands: { command: string; args: readonly string[]; deadlineMs: number }[] = [];
  const execute = async (command: ObservationCommand): Promise<void> => {
    commands.push({ command: command.command, args: command.args, deadlineMs: command.deadlineMs });
    await run(command);
  };
  try {
    if (input.mode === "source") {
      const resourcesFile = input.resourcesFile ?? join(directory, "resources.json");
      if (!input.resourcesFile)
        await execute({
          command: process.execPath,
          args: [resolve("tests/fixtures/prepare-gateway-resources.ts"), resourcesFile],
          cwd: resolve("."),
          environment: observationEnvironment(),
          log: join(input.reportDirectory, "resources.log"),
          deadlineMs: 35000,
          signal,
        });
      regularFile(resourcesFile);
      resources = { path: resourcesFile, sha256: digest(resourcesFile) };
      selected = { ...input, resourcesFile };
    } else {
      workspace = artifactWorkspace(input);
      selected = {
        ...input,
        gateway: workspace.gateway,
        host: workspace.host,
        owned: workspace.owned,
      };
    }
    const config = join(directory, "input.json");
    writeFileSync(config, JSON.stringify(runnerInput(selected)), { mode: 0o600, flag: "wx" });
    await execute({
      command: "pnpm",
      args: [
        "exec",
        "vp",
        "test",
        "run",
        "--config",
        "tests/fixtures/observation-acceptance.config.ts",
        "--reporter=json",
        `--outputFile=${join(input.reportDirectory, "verification.json")}`,
      ],
      cwd: resolve("."),
      environment: {
        ...observationEnvironment(),
        OBSERVATION_INPUT: config,
        OBSERVATION_MODE: mode,
      },
      log: join(input.reportDirectory, "command.log"),
      deadlineMs: 1800000,
      signal,
    });
    const report: unknown = JSON.parse(
      readFileSync(join(input.reportDirectory, "verification.json"), "utf8"),
    );
    verifyObservationReport(report);
    workspace?.verify();
    if (input.mode === "accepted") checkAcceptedContext(input.gateway, revision);
    if (resources)
      assert.equal(digest(resources.path), resources.sha256, "Shared resources unchanged");
    assert.deepEqual(
      sourceDigests(),
      before,
      "Exact source, fixture and delivery inputs remain unchanged",
    );
    success = true;
  } finally {
    try {
      writeFileSync(
        join(input.reportDirectory, "evidence.json"),
        JSON.stringify(
          {
            success,
            mode,
            revision,
            node: process.version,
            groups: observationGroups,
            commands,
            inputs: input,
            executed: selected,
            resources,
            sourceDigests: before,
          },
          null,
          2,
        ) + "\n",
        { mode: 0o600, flag: "wx" },
      );
    } finally {
      workspace?.close();
      rmSync(directory, { recursive: true, force: true });
    }
  }
}
if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const [, , mode, inputFile] = process.argv;
  assert.ok(
    mode && inputFile && process.argv.length === 4,
    "Usage: observation-acceptance.ts source|bundles|accepted /absolute/input.json",
  );
  regularFile(inputFile);
  const value: unknown = JSON.parse(readFileSync(inputFile, "utf8"));
  const controller = new AbortController();
  const abort = (): void => controller.abort();
  process.once("SIGINT", abort);
  process.once("SIGTERM", abort);
  try {
    await runObservationAcceptance(mode, value, runObservationProcess, controller.signal);
  } finally {
    process.off("SIGINT", abort);
    process.off("SIGTERM", abort);
  }
}
