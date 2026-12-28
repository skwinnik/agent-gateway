import { afterEach, expect, test } from "vite-plus/test";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const roots: string[] = [];
const scratch = () => {
  const root = mkdtempSync(join(tmpdir(), "delivery-registry-"));
  roots.push(root);
  return root;
};
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));
const sha = "a".repeat(40);
const body = JSON.stringify({
  schemaVersion: 2,
  mediaType: "application/vnd.oci.image.manifest.v1+json",
  config: {
    mediaType: "application/vnd.oci.image.config.v1+json",
    digest: `sha256:${"c".repeat(64)}`,
    size: 12,
  },
  layers: [],
});
const digest = `sha256:${createHash("sha256").update(body).digest("hex")}`;
const repository = "example/agent-gateway";
const validUnknown = [
  undefined,
  null,
  "repository unavailable",
  7,
  false,
  {},
  { reason: "not created" },
  ["not created", { reason: null }],
  { Name: repository },
  [{ Name: repository }],
];
const invalidUnknown = [
  { Name: "other/agent-gateway" },
  { name: repository, Name: "other/agent-gateway" },
  { name: [repository] },
  { Name: { name: repository } },
  { name: null },
  [{ Name: "other/agent-gateway" }],
  { context: { name: "other/agent-gateway" } },
];
const cases = [
  "uncreated",
  "empty",
  "null tags",
  "other tags",
  "identical",
  "conflict",
  "unauthorized",
  "forbidden",
  "network",
  "server",
  "redirect",
  "unknown 404",
  "mixed errors",
  "wrong error name",
  "invalid json",
  "duplicate json",
  "wrong name",
  "missing tags",
  "bad tags",
  "bad tag",
  "duplicate tags",
  "pagination",
  "empty pagination",
  "bad status",
  "errors on success",
  "pull only",
  "push only",
  "no grants",
  "wrong grant",
  "bad jwt",
  "conflicting token",
  "token denied",
  "bad digest",
  "copy failure",
  "post-copy mismatch",
  "anonymous denied",
  "anonymous unavailable",
  "anonymous malformed",
  "anonymous mismatch",
  "digest denied",
  "digest mismatch",
  "identical anonymous denied",
  "invalid source",
  "invalid manifest",
  "invalid username",
  "http error uncreated",
  "ambiguous content type",
  "malformed status",
  "non-object json",
  "head unavailable",
  "termination",
  "tool drift",
  "checked malformed",
  "checked schema",
  "identical anonymous unavailable",
  "identical anonymous malformed",
  "identical anonymous mismatch",
  "identical digest denied",
  "identical digest mismatch",
];
const unknownCases = [
  ...validUnknown.map((detail, index) => ({
    scenario: `NAME_UNKNOWN valid ${index}`,
    success: true,
    errorFixture: {
      status: 404,
      body: { errors: [{ code: "NAME_UNKNOWN", ...(detail === undefined ? {} : { detail }) }] },
    },
  })),
  ...invalidUnknown.map((detail, index) => ({
    scenario: `NAME_UNKNOWN invalid ${index}`,
    success: false,
    errorFixture: { status: 404, body: { errors: [{ code: "NAME_UNKNOWN", detail }] } },
  })),
  ...[200, 204, 301, 401, 403, 500, "404"].map((status) => ({
    scenario: `NAME_UNKNOWN status ${status}`,
    success: false,
    errorFixture: { status, body: { errors: [{ code: "NAME_UNKNOWN" }] } },
  })),
  ...[
    { errors: [{ code: "NAME_UNKNOWN" }, { code: "DENIED" }] },
    { errors: [{ code: "NAME_UNKNOWN" }, { code: "NAME_UNKNOWN" }] },
    { errors: [] },
    { errors: { code: "NAME_UNKNOWN" } },
    { errors: [null] },
    { errors: [{}] },
    { errors: [{ code: ["NAME_UNKNOWN"] }] },
    { errors: [{ code: "NAME_UNKNOWN", Name: "other/agent-gateway" }] },
    { errors: [{ code: "NAME_UNKNOWN" }], tags: [] },
  ].map((body, index) => ({
    scenario: `NAME_UNKNOWN body ${index}`,
    success: false,
    errorFixture: { status: 404, body },
  })),
];

test.each([
  ...cases.map((scenario) => ({
    scenario,
    success: [
      "uncreated",
      "empty",
      "null tags",
      "other tags",
      "identical",
      "http error uncreated",
    ].includes(scenario),
    errorFixture: null,
  })),
  ...unknownCases,
])(
  "registry state, copy and anonymous readback: $scenario",
  ({ scenario, success, errorFixture }) => {
    const root = scratch();
    copyFileSync("devops/fixtures/json.py", join(root, "json.py"));
    const checkedBody =
      scenario === "checked malformed" ? "not json" : scenario === "checked schema" ? "{}" : body;
    const checkedDigest = `sha256:${createHash("sha256").update(checkedBody).digest("hex")}`;
    const result = spawnSync("/usr/bin/python3", ["-I", resolve("devops/registry.simulate.py")], {
      cwd: root,
      encoding: "utf8",
      env: {
        PATH: "/usr/bin:/bin",
        RUNNER_TEMP: root,
        SCENARIO: scenario,
        ERROR_FIXTURE: JSON.stringify(errorFixture),
        SOURCE: scenario === "invalid source" ? "bad" : sha,
        MANIFEST: scenario === "invalid manifest" ? "bad" : checkedDigest,
        DOCKERHUB_USERNAME: scenario === "invalid username" ? "bad/name" : "example",
        DOCKERHUB_TOKEN: "synthetic-secret",
        BODY: checkedBody,
        REGCTL_CONFIG: "inherited",
        DOCKER_CONFIG: "inherited",
        HOME: "inherited",
        PYTHONPATH: root,
      },
    });

    expect(result.status === 0, result.stderr).toBe(success);
    expect(result.stdout + result.stderr).toBe("");
    expect(readdirSync(root).sort()).toEqual(
      readdirSync(root).includes("events.json")
        ? ["events.json", "json.py", "regctl"]
        : ["json.py", "regctl"],
    );
    const events: unknown = readdirSync(root).includes("events.json")
      ? JSON.parse(readFileSync(join(root, "events.json"), "utf8"))
      : [];
    if (!Array.isArray(events) || !events.every((event: unknown) => typeof event === "string"))
      throw new Error("Invalid event log");
    if (success) expect(events.slice(-2)).toEqual(["anonymous tag", "anonymous digest"]);
    expect(events.includes("copy")).toBe(
      (success && scenario !== "identical") ||
        [
          "copy failure",
          "termination",
          "checked malformed",
          "checked schema",
          "post-copy mismatch",
          "anonymous denied",
          "anonymous unavailable",
          "anonymous malformed",
          "anonymous mismatch",
          "digest denied",
          "digest mismatch",
        ].includes(scenario),
    );
    expect(digest).toMatch(/^sha256:[a-f0-9]{64}$/);
  },
);

test("controlled shadow module would execute without Python isolation", () => {
  const root = scratch();
  copyFileSync("devops/fixtures/json.py", join(root, "json.py"));
  const result = spawnSync("/usr/bin/python3", [resolve("devops/publish/registry.py")], {
    cwd: root,
    encoding: "utf8",
    env: {
      PATH: "/usr/bin:/bin",
      PYTHONPATH: root,
      RUNNER_TEMP: root,
      SOURCE: sha,
      MANIFEST: digest,
    },
  });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("An untrusted data file shadowed the Python standard library");
});
