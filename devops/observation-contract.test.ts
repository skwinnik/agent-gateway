import { expect, test } from "vite-plus/test";
import {
  observationGroups,
  parseObservationInput,
  verifyObservationReport,
} from "./observation-contract.ts";

function report() {
  const assertionResults = observationGroups.flatMap(([group, count]) =>
    Array.from({ length: count }, (_, index) => ({
      ancestorTitles: [group],
      title: `case ${index}`,
      status: "passed",
      failureMessages: new Array<string>(),
    })),
  );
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
    testResults: [{ status: "passed", message: "", assertionResults }],
  };
}
test("accepts every required observation and parent Host registration exactly once", () => {
  expect(() => verifyObservationReport(report())).not.toThrow();
});
test.each([
  "skip",
  "missing",
  "duplicate",
  "wrong group",
  "runtime",
  "failed",
  "counter",
  "malformed",
])("rejects misleading green report: %s", (mode) => {
  const value = report();
  const results = value.testResults[0].assertionResults;
  if (mode === "skip") results[0].status = "pending";
  if (mode === "missing") results.pop();
  if (mode === "duplicate") results[1] = { ...results[0] };
  if (mode === "wrong group") results[0].ancestorTitles = ["not observation"];
  if (mode === "failed") results[0].failureMessages.push("assertion failed");
  if (mode === "counter") value.numPassedTests--;
  const input: unknown =
    mode === "runtime"
      ? { ...value, unhandledErrors: ["late rejection"] }
      : mode === "malformed"
        ? { ...value, testResults: null }
        : value;
  expect(() => verifyObservationReport(input)).toThrow();
});
const source = { revision: "a".repeat(40), reportDirectory: "/tmp/private-observation-report" };
const artifact = { path: "/tmp/index.mjs", sha256: "b".repeat(64) };
test("source and artifact modes have disjoint required inputs", () => {
  expect(parseObservationInput("source", source).mode).toBe("source");
  expect(() => parseObservationInput("accepted", source)).toThrow();
  expect(() =>
    parseObservationInput("bundles", { ...source, gateway: artifact, host: artifact }),
  ).toThrow();
  expect(() => parseObservationInput("source", { ...source, owned: artifact })).toThrow();
  expect(() => parseObservationInput("source", { ...source, revision: "short" })).toThrow();
  expect(() =>
    parseObservationInput("source", { ...source, testNamePattern: "positive" }),
  ).toThrow();
  expect(() => parseObservationInput("unknown", source)).toThrow();
  expect(() =>
    parseObservationInput("accepted", {
      ...source,
      gateway: artifact,
      host: artifact,
      owned: { ...artifact, path: "relative" },
    }),
  ).toThrow();
  expect(
    parseObservationInput("accepted", {
      ...source,
      gateway: artifact,
      host: artifact,
      owned: artifact,
    }).mode,
  ).toBe("accepted");
});
