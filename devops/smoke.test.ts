import { afterEach, expect, test } from "vite-plus/test";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  chmodSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const roots: string[] = [];
const scratch = () => {
  const root = mkdtempSync(join(tmpdir(), "delivery-smoke-"));
  roots.push(root);
  return root;
};
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));
const revision = "a".repeat(40);
const manifest = `sha256:${"c".repeat(64)}`;
const config = `sha256:${createHash("sha256").update("synthetic config").digest("hex")}`;

function tools(root: string, scenario: string) {
  const bin = join(root, "bin");
  expect(spawnSync("mkdir", [bin]).status).toBe(0);
  for (const name of ["docker", "curl"])
    symlinkSync(resolve("devops/tool-fixture.sh"), join(bin, name));
  const regctl = join(root, "regctl");
  copyFileSync("devops/tool-fixture.sh", regctl);
  chmodSync(regctl, 0o755);
  const candidate = scenario === "classic" ? config : manifest;
  const container =
    scenario === "container mismatch"
      ? `sha256:${"f".repeat(64)}`
      : scenario === "containerd config identity"
        ? config
        : candidate;
  const created = spawnSync("/usr/bin/python3", [
    "-I",
    "devops/docker-config-fixture.py",
    join(root, "saved.tar"),
    scenario,
  ]);
  expect(created.status).toBe(0);
  writeFileSync(
    join(root, "manifest.json"),
    JSON.stringify({
      schemaVersion: 2,
      mediaType: "application/vnd.oci.image.manifest.v1+json",
      config: { digest: config },
      layers: [],
    }),
  );
  return {
    regctl,
    env: {
      TMPDIR: root,
      PATH: `${bin}:/usr/bin:/bin`,
      FIXTURE_ROOT: root,
      FIXTURE_SCENARIO: scenario,
      ACTUAL_MANIFEST: manifest,
      CANDIDATE_ID: candidate,
      CONTAINER_ID: container,
      SOURCE_REVISION: revision,
    },
  };
}

test.each([
  "classic",
  "containerd",
  "containerd config identity",
  "bad-health",
  "bad-health-status",
  "bad-revision-status",
  "newline-health",
  "bad-revision",
  "termination",
  "mismatch",
  "swapped",
  "missing",
  "duplicate",
  "ambiguous",
  "link",
  "container mismatch",
])("smoke checks the local image and exact probes: %s", (scenario) => {
  const root = scratch();
  const fixture = tools(root, scenario);
  const result = spawnSync(
    "bash",
    [
      "devops/smoke.sh",
      `ocidir://${root}/layout@${manifest}`,
      manifest,
      revision,
      config,
      fixture.regctl,
    ],
    { encoding: "utf8", env: fixture.env },
  );
  const valid = ["classic", "containerd", "containerd config identity"].includes(scenario);
  expect(result.status === 0, result.stderr).toBe(valid);
  expect(readdirSync(root).includes("ran")).toBe(
    valid ||
      scenario === "container mismatch" ||
      scenario.startsWith("bad-") ||
      scenario === "newline-health" ||
      scenario === "termination",
  );
  expect(readdirSync(root).includes("removed")).toBe(
    valid ||
      scenario === "container mismatch" ||
      scenario.startsWith("bad-") ||
      scenario === "newline-health" ||
      scenario === "termination",
  );
});

test.each(["unchanged", "import-swap", "smoke-swap", "invalid-manifest"])(
  "original OCI archive stays bound through handoff: %s",
  (scenario) => {
    const root = scratch();
    const fixture = tools(root, scenario === "unchanged" ? "classic" : scenario);
    const archive = join(root, "image.tar");
    const output = join(root, "output");
    writeFileSync(archive, "approved archive");
    const result = spawnSync(
      "bash",
      ["devops/inspect-image.sh", archive, join(root, "layout"), revision, fixture.regctl],
      {
        encoding: "utf8",
        env: {
          ...fixture.env,
          GITHUB_OUTPUT: output,
          ACTUAL_MANIFEST: scenario === "invalid-manifest" ? "invalid" : manifest,
        },
      },
    );
    expect(result.status === 0, result.stderr).toBe(scenario === "unchanged");
    if (scenario === "unchanged") {
      const checksum = createHash("sha256").update(readFileSync(archive)).digest("hex");
      expect(readFileSync(output, "utf8")).toBe(`manifest=${manifest}\nchecksum=${checksum}\n`);
    } else expect(readdirSync(root)).not.toContain("output");
  },
);

test("checksum failure stops Buildx before create or build", () => {
  const root = scratch();
  const curl = join(root, "curl");
  copyFileSync("devops/tool-fixture.sh", curl);
  chmodSync(curl, 0o755);
  const context = join(root, "context");
  expect(spawnSync("mkdir", [context]).status).toBe(0);
  const result = spawnSync(
    "bash",
    ["devops/build-image.sh", context, join(root, "image.tar"), join(root, "buildx"), curl],
    {
      encoding: "utf8",
      env: { PATH: "/usr/bin:/bin", FIXTURE_MODE: "download-bad" },
    },
  );
  expect(result.status).not.toBe(0);
  expect(readdirSync(root)).not.toContain("image.tar");
});

test("verified Buildx command uses the absolute tool, pinned builder and timestamp rewrite", () => {
  const root = scratch();
  const tool = join(root, "buildx");
  const context = join(root, "context");
  const archive = join(root, "image.tar");
  copyFileSync("devops/tool-fixture.sh", tool);
  chmodSync(tool, 0o755);
  expect(spawnSync("mkdir", [context]).status).toBe(0);
  const result = spawnSync("bash", ["devops/build-image-verified.sh", tool, context, archive], {
    encoding: "utf8",
    env: { PATH: "/usr/bin:/bin", FIXTURE_ROOT: root },
  });
  expect(result.status, result.stderr).toBe(0);
  const calls = readFileSync(join(root, "buildx-calls"), "utf8").trim().split("\n");
  const epoch = spawnSync("git", ["show", "-s", "--format=%ct", "HEAD"], {
    encoding: "utf8",
  }).stdout.trim();
  expect(calls).toEqual([
    "create --name delivery --driver docker-container --driver-opt image=moby/buildkit@sha256:60bfb07e39a6e524e78e6c4723114902c6b61ee36714493e357e39861bea753b --use",
    `build --platform linux/amd64 --provenance=false --sbom=false --build-arg SOURCE_DATE_EPOCH=${epoch} --output type=oci,dest=${archive},rewrite-timestamp=true ${context}`,
  ]);
  expect(readFileSync(archive, "utf8")).toBe("synthetic OCI archive");
});

test("full builder verifies the pinned download before absolute create/build", () => {
  const root = scratch();
  const context = join(root, "context");
  const archive = join(root, "image.tar");
  const tool = join(root, "buildx");
  expect(spawnSync("mkdir", [context]).status).toBe(0);
  for (const name of ["curl", "sha256sum"]) {
    copyFileSync("devops/tool-fixture.sh", join(root, name));
    chmodSync(join(root, name), 0o755);
  }
  const result = spawnSync(
    "bash",
    ["devops/build-image.sh", context, archive, tool, join(root, "curl"), join(root, "sha256sum")],
    {
      encoding: "utf8",
      env: {
        PATH: "/usr/bin:/bin",
        FIXTURE_ROOT: root,
        FIXTURE_MODE: "download-buildx",
        FIXTURE_TOOL_SOURCE: resolve("devops/tool-fixture.sh"),
      },
    },
  );
  expect(result.status, result.stderr).toBe(0);
  expect(readFileSync(join(root, "chronology"), "utf8").split("\n")).toEqual([
    "download",
    `checksum 9426a15411f35f635afef3f5d3bae53155c3e30d26dee430cc968e13d34be49f  ${tool}`,
    `${tool} create`,
    `${tool} build`,
    "",
  ]);
  const epoch = spawnSync("git", ["show", "-s", "--format=%ct", "HEAD"], {
    encoding: "utf8",
  }).stdout.trim();
  expect(readFileSync(join(root, "buildx-calls"), "utf8").split("\n")).toEqual([
    "create --name delivery --driver docker-container --driver-opt image=moby/buildkit@sha256:60bfb07e39a6e524e78e6c4723114902c6b61ee36714493e357e39861bea753b --use",
    `build --platform linux/amd64 --provenance=false --sbom=false --build-arg SOURCE_DATE_EPOCH=${epoch} --output type=oci,dest=${archive},rewrite-timestamp=true ${context}`,
    "",
  ]);
  expect(readFileSync(archive, "utf8")).toBe("synthetic OCI archive");
});

test.each(["", "install --frozen-lockfile", "check", "test", "build"])(
  "check command stops after failure: %s",
  (failure) => {
    const root = scratch();
    symlinkSync(resolve("devops/tool-fixture.sh"), join(root, "pnpm"));
    const result = spawnSync("bash", ["devops/check.sh"], {
      env: { PATH: `${root}:/usr/bin:/bin`, FIXTURE_ROOT: root, FAIL_COMMAND: failure },
    });
    expect(result.status === 0).toBe(failure === "");
    const commands = ["install --frozen-lockfile", "check", "test", "build"];
    expect(readFileSync(join(root, "check-calls"), "utf8").trim().split("\n")).toEqual(
      failure ? commands.slice(0, commands.indexOf(failure) + 1) : commands,
    );
  },
);
