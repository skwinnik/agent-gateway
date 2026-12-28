import { mkdtempSync, readdirSync, readFileSync, existsSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync, execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { launch, ready, stop, requireAcceptedEntry } from "../source-fixture.mjs";
import { packageWorkspace } from "../../devops/package-context.ts";

const workspace = packageWorkspace(process.argv.slice(2));
const { context, stateDir } = workspace;
let verified = false;
let child;
const reportDir = mkdtempSync(join(tmpdir(), "package-verification-"));
chmodSync(reportDir, 0o700);
const reportFile = join(reportDir, "verification.json");
try {
  const revision = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  assert.ok(/^[a-f0-9]{40}$/.test(revision), "Independent HEAD must be a full SHA");
  assert.ok(process.env.STORAGE_BUNDLES !== "1", "Package acceptance requires explicit entries");
  const packed = spawnSync("bash", ["devops/package.sh", context], {
    encoding: "utf8",
    timeout: 30000,
  });
  assert.equal(packed.status, 0, "Package validation failed");
  assert.deepEqual(readdirSync(context).sort(), ["Dockerfile", "index.mjs"]);
  assert.ok(readFileSync(join(context, "Dockerfile"), "utf8").includes(revision));
  const entry = join(context, "index.mjs");
  requireAcceptedEntry(entry);
  const acceptedBytes = readFileSync(entry);
  assert.ok(
    acceptedBytes.equals(readFileSync("apps/gateway/dist/index.mjs")),
    "Accepted build bytes",
  );
  for (let dir = context; ; dir = dirname(dir)) {
    assert.ok(
      !existsSync(join(dir, "node_modules")),
      "Accepted package has no installed dependencies",
    );
    if (dirname(dir) === dir) break;
  }
  const run = async (args) => {
    const process = launch(entry, args);
    try {
      return await process.done;
    } finally {
      await stop(process);
    }
  };
  for (const configured of [false, true]) {
    if (configured) assert.equal((await run(["storage", "init", "--state-dir", stateDir])).code, 0);
    child = launch(entry, configured ? ["--state-dir", stateDir] : []);
    await ready(child);
    for (const [path, status, body] of [
      ["/healthz", 200, "ok"],
      ["/revision", 200, revision],
      ["/missing", 404, ""],
    ]) {
      const response = await fetch("http://127.0.0.1:8080" + path);
      assert.equal(response.status, status);
      assert.equal(await response.text(), body);
    }
    child.child.kill("SIGTERM");
    assert.equal((await child.done).code, 0);
    if (configured) {
      assert.equal((await run(["storage", "status", "--state-dir", stateDir])).code, 0);
      assert.equal((await run(["storage", "init", "--state-dir", stateDir])).code, 0);
      assert.equal((await run(["storage", "status", "--state-dir", stateDir])).code, 0);
    }
  }
  const verification = spawnSync(
    "pnpm",
    [
      "exec",
      "vp",
      "test",
      "run",
      "--config",
      "tests/fixtures/package-acceptance.config.ts",
      "--reporter=json",
      `--outputFile=${reportFile}`,
    ],
    {
      encoding: "utf8",
      env: { ...process.env, ACCEPTED_GATEWAY_ENTRY: entry, ACCEPTED_GATEWAY_REVISION: revision },
      timeout: 600000,
      stdio: "ignore",
    },
  );
  assert.ok(acceptedBytes.equals(readFileSync(entry)), "Accepted entry remains unchanged");
  assert.ok(
    acceptedBytes.equals(readFileSync("apps/gateway/dist/index.mjs")),
    "Build bytes remain unchanged",
  );
  assert.deepEqual(readdirSync(context).sort(), ["Dockerfile", "index.mjs"]);
  assert.equal(verification.status, 0, "Package verification failed; private report retained");
  const report = JSON.parse(readFileSync(reportFile, "utf8"));
  const expectedGroups = [
    ["accepted administration", 148],
    ["accepted routes", 146],
    ["accepted serving disabled", 24],
    ["accepted serving enabled", 24],
    ["accepted registry", 1],
    ["accepted agent requests", 1],
    ["accepted agent tunnels", 27],
    ["accepted Host real gateway", 2],
    ["accepted Host independent peer", 15],
    ["accepted channel access", 7],
  ];
  const expectedCount = expectedGroups.reduce((total, [, count]) => total + count, 0);
  assert.equal(report.success, true);
  assert.equal(report.numTotalTests, expectedCount);
  assert.equal(report.numPassedTests, expectedCount);
  for (const field of [
    "numFailedTests",
    "numPendingTests",
    "numTodoTests",
    "numFailedTestSuites",
    "numPendingTestSuites",
  ])
    assert.equal(report[field], 0);
  assert.ok(report.numTotalTestSuites > 0);
  assert.ok(!report.numRuntimeErrorTestSuites);
  assert.ok(!report.unhandledErrors?.length);
  assert.equal(report.testResults.length, 1);
  const suite = report.testResults[0];
  assert.equal(suite.status, "passed");
  assert.ok(!suite.message && !suite.testExecError);
  const results = suite.assertionResults;
  assert.equal(results.length, expectedCount);
  assert.ok(
    results.every((result) => result.status === "passed" && !result.failureMessages.length),
  );
  for (const result of results) {
    assert.equal(
      expectedGroups.filter(([group]) => result.ancestorTitles.includes(group)).length,
      1,
      "Every assertion belongs to exactly one expected group",
    );
    assert.equal(
      new Set(result.ancestorTitles).size,
      result.ancestorTitles.length,
      "No duplicated group ancestors",
    );
  }
  assert.equal(
    new Set(results.map((result) => JSON.stringify([result.ancestorTitles, result.title]))).size,
    results.length,
    "No duplicate acceptance registrations",
  );
  for (const [group, count] of expectedGroups) {
    const registered = results.filter((result) => result.ancestorTitles.includes(group));
    assert.equal(registered.length, count, "All acceptance groups must register");
  }
  console.log(
    "Actual pack accepted: exactly two context files, stamped revision, exact probes, isolated init/status, configured reopen and administrative acceptance",
  );
  verified = true;
} catch {
  console.error(
    "Actual package acceptance failed; private verification report retained when produced",
  );
  process.exitCode = 1;
} finally {
  try {
    if (child) await stop(child);
  } catch {
    verified = false;
    process.exitCode = 1;
  } finally {
    const retained = workspace.finish(verified);
    if (retained) console.log(retained);
  }
}
