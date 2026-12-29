import { afterEach, expect, test } from "vite-plus/test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { observationGroups } from "./observation-contract.ts";
import type { ObservationCommand } from "./observation-process.ts";
import { runObservationAcceptance } from "./observation-acceptance.ts";
const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));
function input() {
  const root = mkdtempSync(join(tmpdir(), "observation-orchestration-"));
  roots.push(root);
  return {
    revision: execFileSync("git", ["rev-parse", "HEAD"], {
      encoding: "utf8",
      timeout: 5000,
    }).trim(),
    reportDirectory: join(root, "report"),
  };
}
function greenReport(): unknown {
  return {
    success: true,
    numTotalTests: 56,
    numPassedTests: 56,
    numFailedTests: 0,
    numPendingTests: 0,
    numTodoTests: 0,
    numFailedTestSuites: 0,
    numPendingTestSuites: 0,
    numTotalTestSuites: 6,
    testResults: [
      {
        status: "passed",
        assertionResults: observationGroups.flatMap(([group, count]) =>
          Array.from({ length: count }, (_, index) => ({
            ancestorTitles: [group],
            title: `case ${index}`,
            status: "passed",
            failureMessages: [],
          })),
        ),
      },
    ],
  };
}
test("prepares shared resources once before a single unfiltered matrix process and retains private evidence", async () => {
  const value = input();
  const commands: ObservationCommand[] = [];
  await runObservationAcceptance("source", value, async (command) => {
    commands.push(command);
    expect(command.environment.NODE_OPTIONS).toBeUndefined();
    if (commands.length === 1) writeFileSync(command.args[1], "{}");
    else {
      expect(command.args).not.toContain("-t");
      const config: unknown = JSON.parse(
        readFileSync(command.environment.OBSERVATION_INPUT, "utf8"),
      );
      expect(config).toMatchObject({ revision: value.revision });
      writeFileSync(
        join(value.reportDirectory, "verification.json"),
        JSON.stringify(greenReport()),
      );
    }
  });
  expect(commands).toHaveLength(2);
  const evidence: unknown = JSON.parse(
    readFileSync(join(value.reportDirectory, "evidence.json"), "utf8"),
  );
  expect(evidence).toMatchObject({ success: true, revision: value.revision, mode: "source" });
  expect(existsSync(commands[0].args[1])).toBe(false);
});
test("fails closed after a child failure and removes owned temporary resources", async () => {
  const value = input();
  const commands: ObservationCommand[] = [];
  await expect(
    runObservationAcceptance("source", value, async (command) => {
      commands.push(command);
      if (commands.length === 1) writeFileSync(command.args[1], "{}");
      else throw new Error("matrix failed");
    }),
  ).rejects.toThrow("matrix failed");
  expect(existsSync(commands[0].args[1])).toBe(false);
  expect(
    JSON.parse(readFileSync(join(value.reportDirectory, "evidence.json"), "utf8")),
  ).toMatchObject({ success: false });
});
test("refuses an unmatched revision before launching or creating evidence", async () => {
  const value = { ...input(), revision: "f".repeat(40) };
  let calls = 0;
  await expect(
    runObservationAcceptance("source", value, async () => {
      calls++;
    }),
  ).rejects.toThrow();
  expect(calls).toBe(0);
  expect(existsSync(value.reportDirectory)).toBe(false);
});
