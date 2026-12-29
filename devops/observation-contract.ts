import assert from "node:assert/strict";
import { isAbsolute } from "node:path";

export const observationGroups: readonly (readonly [string, number])[] = [
  ["observation native", 28],
  ["observation Host gateway", 4],
  ["observation Host lifecycle", 2],
  ["observation Host peer", 7],
  ["observation Host transport", 15],
];
export type ObservationArtifact = Readonly<{ path: string; sha256: string }>;
type CommonInput = Readonly<{ revision: string; reportDirectory: string }>;
export type ObservationInput = CommonInput &
  (
    | Readonly<{ mode: "source"; resourcesFile?: string }>
    | Readonly<{
        mode: "bundles" | "accepted";
        gateway: ObservationArtifact;
        host: ObservationArtifact;
        owned: ObservationArtifact;
      }>
  );
export function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function absolute(value: unknown): string {
  assert.ok(typeof value === "string" && isAbsolute(value), "Absolute path required");
  return value;
}
function artifact(value: unknown): ObservationArtifact {
  assert.ok(object(value), "Artifact path and SHA-256 required; source fallback forbidden");
  assert.deepEqual(Object.keys(value).sort(), ["path", "sha256"]);
  assert.ok(typeof value.sha256 === "string" && /^[a-f0-9]{64}$/.test(value.sha256));
  return { path: absolute(value.path), sha256: value.sha256 };
}
export function parseObservationInput(mode: string, value: unknown): ObservationInput {
  assert.ok(
    ["source", "bundles", "accepted"].includes(mode),
    "Expected source, bundles or accepted",
  );
  assert.ok(object(value));
  assert.ok(
    typeof value.revision === "string" && /^[a-f0-9]{40}$/.test(value.revision),
    "Full revision required",
  );
  const common = { revision: value.revision, reportDirectory: absolute(value.reportDirectory) };
  const allowed =
    mode === "source"
      ? ["revision", "reportDirectory", "resourcesFile"]
      : ["revision", "reportDirectory", "gateway", "host", "owned"];
  assert.ok(
    Object.keys(value).every((key) => allowed.includes(key)),
    "Unknown input field",
  );
  if (mode === "source")
    return {
      ...common,
      mode,
      ...(value.resourcesFile === undefined
        ? {}
        : { resourcesFile: absolute(value.resourcesFile) }),
    };
  assert.ok(mode === "bundles" || mode === "accepted");
  return {
    ...common,
    mode,
    gateway: artifact(value.gateway),
    host: artifact(value.host),
    owned: artifact(value.owned),
  };
}
export function verifyObservationReport(value: unknown): void {
  assert.ok(object(value), "Expected JSON test report");
  const expected = observationGroups.reduce((total, [, count]) => total + count, 0);
  assert.equal(value.success, true);
  assert.equal(value.numTotalTests, expected);
  assert.equal(value.numPassedTests, expected);
  for (const field of [
    "numFailedTests",
    "numPendingTests",
    "numTodoTests",
    "numFailedTestSuites",
    "numPendingTestSuites",
  ])
    assert.equal(value[field], 0, field);
  assert.ok(typeof value.numTotalTestSuites === "number" && value.numTotalTestSuites > 0);
  assert.ok(value.numRuntimeErrorTestSuites === undefined || value.numRuntimeErrorTestSuites === 0);
  assert.ok(
    value.unhandledErrors === undefined ||
      (Array.isArray(value.unhandledErrors) && value.unhandledErrors.length === 0),
  );
  assert.ok(
    Array.isArray(value.testResults) && value.testResults.length === 1,
    "Exactly one matrix runner",
  );
  const suite: unknown = value.testResults[0];
  assert.ok(object(suite) && suite.status === "passed" && !suite.message && !suite.testExecError);
  assert.ok(Array.isArray(suite.assertionResults) && suite.assertionResults.length === expected);
  const identities = new Set<string>();
  const counts = new Map<string, number>();
  for (const result of suite.assertionResults) {
    assert.ok(object(result));
    assert.equal(result.status, "passed", "No skipped, pending, todo or failed assertions");
    assert.ok(Array.isArray(result.failureMessages) && result.failureMessages.length === 0);
    assert.ok(typeof result.title === "string" && result.title.length > 0);
    assert.ok(
      Array.isArray(result.ancestorTitles) &&
        result.ancestorTitles.every((title: unknown) => typeof title === "string"),
    );
    const ancestors: unknown[] = result.ancestorTitles;
    assert.equal(new Set(ancestors).size, ancestors.length);
    const groups = observationGroups.filter(([group]) => ancestors.includes(group));
    assert.equal(groups.length, 1, "Exactly one expected group per assertion");
    const [group] = groups[0];
    counts.set(group, (counts.get(group) ?? 0) + 1);
    const identity = JSON.stringify([ancestors, result.title]);
    assert.ok(!identities.has(identity), "No duplicate registrations");
    identities.add(identity);
  }
  for (const [group, count] of observationGroups) assert.equal(counts.get(group), count, group);
}
