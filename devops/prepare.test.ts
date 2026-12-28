import { afterEach, expect, test } from "vite-plus/test";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const roots: string[] = [];
const scratch = () => {
  const root = mkdtempSync(join(tmpdir(), "delivery-prepare-"));
  roots.push(root);
  return root;
};
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));
const sha = "a".repeat(40);
const digest = `sha256:${"c".repeat(64)}`;
const binding = {
  EVENT: "push",
  REF: "refs/heads/main",
  RESULT: "success",
  SOURCE: sha,
  EXPECTED_SOURCE: sha,
  RUN: "123",
  EXPECTED_RUN: "123",
  ATTEMPT: "1",
  EXPECTED_ATTEMPT: "1",
  ARTIFACT: "456",
  CHECKSUM: "d".repeat(64),
  MANIFEST: digest,
};

test("binding accepts only the current successful main producer", () => {
  const result = spawnSync("bash", ["devops/prepare/binding.sh"], {
    env: { PATH: "/usr/bin:/bin", ...binding },
  });
  expect(result.status).toBe(0);
});

test.each([
  { EVENT: "pull_request" },
  { REF: "refs/heads/topic" },
  { RESULT: "failure" },
  { RESULT: "skipped" },
  { RESULT: "" },
  { ARTIFACT: "" },
  { ARTIFACT: "1,2" },
  { SOURCE: "b".repeat(40) },
  { RUN: "122" },
  { ATTEMPT: "2" },
  { CHECKSUM: "" },
  { MANIFEST: "" },
  { MANIFEST: "sha256:bad" },
])("binding rejects drift %j", (change) => {
  const result = spawnSync("bash", ["devops/prepare/binding.sh"], {
    env: { PATH: "/usr/bin:/bin", ...binding, ...change },
  });
  expect(result.status).not.toBe(0);
});

test.each([
  "valid",
  "extra",
  "newline-entry",
  "layout-link",
  "tool-link",
  "tool-pin",
  "link",
  "hardlink",
  "checksum",
  "manifest",
  "import-swap",
])("publisher intake refuses untrusted artifact drift: %s", (scenario) => {
  const root = scratch();
  const incoming = join(root, "incoming");
  const bin = join(root, "regctl");
  expect(spawnSync("mkdir", [incoming, bin]).status).toBe(0);
  const archive = join(incoming, "image.tar");
  writeFileSync(archive, "synthetic OCI archive");
  if (scenario === "extra") writeFileSync(join(incoming, "extra"), "unexpected");
  if (scenario === "newline-entry") writeFileSync(join(incoming, "\n"), "unexpected");
  if (scenario === "layout-link") symlinkSync(join(root, "outside"), join(root, "layout"));
  if (scenario === "link") {
    rmSync(archive);
    symlinkSync(join(root, "outside"), archive);
    writeFileSync(join(root, "outside"), "synthetic OCI archive");
  }
  if (scenario === "hardlink")
    expect(spawnSync("ln", [archive, join(root, "second-link")]).status).toBe(0);
  const regctl = join(bin, "regctl");
  copyFileSync("devops/tool-fixture.sh", regctl);
  chmodSync(regctl, 0o755);
  const checksum = createHash("sha256").update("synthetic OCI archive").digest("hex");
  const regctlDigest = createHash("sha256").update(readFileSync(regctl)).digest("hex");
  if (scenario === "tool-link") {
    copyFileSync(regctl, join(root, "outside-tool"));
    rmSync(regctl);
    symlinkSync(join(root, "outside-tool"), regctl);
  }
  const result = spawnSync(
    "bash",
    ["devops/prepare/archive.sh", scenario === "tool-pin" ? "f".repeat(64) : regctlDigest],
    {
      encoding: "utf8",
      env: {
        PATH: "/usr/bin:/bin",
        RUNNER_TEMP: root,
        CHECKSUM: scenario === "checksum" ? "f".repeat(64) : checksum,
        MANIFEST: digest,
        ACTUAL_MANIFEST: scenario === "manifest" ? `sha256:${"e".repeat(64)}` : digest,
        FIXTURE_SCENARIO: scenario,
        FIXTURE_ROOT: root,
      },
    },
  );
  expect(result.status === 0, result.stderr).toBe(scenario === "valid");
  if (scenario === "valid") expect(readFileSync(archive, "utf8")).toBe("synthetic OCI archive");
});

test.each([
  { args: [] },
  { args: ["2099-01-01T00:00:00Z"] },
  { args: ["invalid"] },
  { args: [new Date().toISOString().replace(/\.\d{3}Z$/, "Z")] },
])("release age gate rejects absent, invalid or young evidence $args", ({ args }) => {
  const result = spawnSync("bash", ["devops/prepare/age.sh", ...args]);
  expect(result.status).not.toBe(0);
});

test("release age gate accepts reviewed old evidence", () => {
  expect(spawnSync("bash", ["devops/prepare/age.sh", "2025-11-09T00:00:00Z"]).status).toBe(0);
});

test.each(["regctl", "pnpm"])("bad downloaded %s bytes cannot execute", (tool) => {
  const root = scratch();
  const bin = join(root, "bin");
  expect(spawnSync("mkdir", [bin]).status).toBe(0);
  for (const name of tool === "pnpm" ? ["curl", "node"] : ["curl"]) {
    copyFileSync("devops/tool-fixture.sh", join(bin, name));
    chmodSync(join(bin, name), 0o755);
  }
  if (tool === "regctl") {
    copyFileSync("devops/tool-fixture.sh", join(root, "curl"));
    chmodSync(join(root, "curl"), 0o755);
  }
  const output = join(root, tool);
  const result = spawnSync(
    "bash",
    [
      tool === "pnpm" ? "devops/bootstrap-pnpm.sh" : "devops/prepare/bootstrap-regctl.sh",
      output,
      tool === "regctl" ? join(root, "curl") : join(bin, "curl"),
    ],
    {
      encoding: "utf8",
      env: { PATH: `${bin}:/usr/bin:/bin`, FIXTURE_MODE: "download-bad" },
    },
  );
  expect(result.status).not.toBe(0);
  if (tool === "regctl") expect(readdirSync(root)).not.toContain("regctl");
  else expect(readdirSync(root)).not.toContain("pnpm");
});

test.each(["valid", "wrong-node", "wrong-pnpm", "linked-curl", "linked-output", "existing-output"])(
  "pnpm setup verifies tools and version: %s",
  (scenario) => {
    const root = scratch();
    const bin = join(root, "bin");
    const packageDir = join(root, "package");
    expect(spawnSync("mkdir", [bin, packageDir]).status).toBe(0);
    for (const name of ["node", "curl", "sha256sum"]) {
      copyFileSync("devops/tool-fixture.sh", join(bin, name));
      chmodSync(join(bin, name), 0o755);
    }
    copyFileSync("devops/tool-fixture.sh", join(packageDir, "pnpm"));
    const archive = join(root, "fixture.tgz");
    expect(spawnSync("/usr/bin/tar", ["-czf", archive, "-C", root, "package/pnpm"]).status).toBe(0);
    const output = join(root, "output");
    if (scenario === "existing-output") {
      expect(spawnSync("mkdir", [output]).status).toBe(0);
      writeFileSync(join(output, "keep"), "not owned");
    }
    if (scenario === "linked-output") symlinkSync(join(root, "absent"), output);
    if (scenario === "linked-curl") {
      rmSync(join(bin, "curl"));
      symlinkSync(join(bin, "node"), join(bin, "curl"));
    }
    const result = spawnSync(
      "bash",
      ["devops/bootstrap-pnpm.sh", output, join(bin, "curl"), join(bin, "sha256sum")],
      {
        encoding: "utf8",
        env: {
          PATH: `${bin}:/usr/bin:/bin`,
          FIXTURE_ROOT: root,
          FIXTURE_MODE: "download-pnpm",
          FIXTURE_ARCHIVE: archive,
          FIXTURE_NODE_VERSION: scenario === "wrong-node" ? "v26.0.0" : "v24.21.0",
          FIXTURE_PNPM_VERSION: scenario === "wrong-pnpm" ? "12.22.0" : "12.23.0",
          GITHUB_PATH: join(root, "github-path"),
        },
      },
    );
    expect(result.status === 0, result.stderr).toBe(scenario === "valid");
    if (scenario === "valid") {
      expect(readFileSync(join(root, "github-path"), "utf8")).toBe(`${output}/bin\n`);
      expect(readdirSync(output)).toEqual(["bin"]);
      expect(readFileSync(join(root, "chronology"), "utf8")).toBe(
        `download\nchecksum 8aeb5ad2b7e71fc3f81f572fb3107449fc0ef8a9be4e4cdf51d9d4992921bb51  ${output}/pnpm.tgz\n`,
      );
    } else {
      expect(readdirSync(root)).not.toContain("github-path");
      if (scenario === "existing-output")
        expect(readFileSync(join(output, "keep"), "utf8")).toBe("not owned");
    }
  },
);

test.each(["", "2099-01-01T00:00:00Z"])(
  "actual builder fails closed for release evidence %s",
  (evidence) => {
    const root = scratch();
    const script = join(root, "build-image.sh");
    writeFileSync(
      script,
      readFileSync("devops/build-image.sh", "utf8").replace("2026-03-31T15:32:35Z", evidence),
    );
    const curl = join(root, "curl");
    copyFileSync("devops/tool-fixture.sh", curl);
    chmodSync(curl, 0o755);
    const result = spawnSync(
      "bash",
      [script, root, join(root, "image.tar"), join(root, "buildx"), curl],
      { env: { PATH: "/usr/bin:/bin", FIXTURE_MODE: "download-bad" } },
    );
    expect(result.status).not.toBe(0);
    expect(readdirSync(root)).not.toContain("buildx");
  },
);
