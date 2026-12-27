import { afterEach, expect, test } from "vite-plus/test";
import { mkdtempSync, writeFileSync, readFileSync, rmSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";

const roots = [];
function scratch() {
  const root = mkdtempSync(join(tmpdir(), "delivery-test-"));
  roots.push(root);
  return root;
}
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));
const sha = "a".repeat(40);
const digest = `sha256:${"c".repeat(64)}`;
function block(name) {
  const text = readFileSync(".github/workflows/delivery.yml", "utf8");
  const value = text.split(`# BEGIN ${name}\n`)[1]?.split(`# END ${name}`)[0];
  if (!value) throw new Error(`Missing ${name}`);
  return value
    .split("\n")
    .map((line) => line.replace(/^          /, ""))
    .join("\n");
}
function shell(code, env = {}, cwd = scratch()) {
  return spawnSync("bash", ["-euo", "pipefail", "-c", code], {
    cwd,
    encoding: "utf8",
    env: { PATH: "/usr/bin:/bin", ...env },
  });
}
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
test("current successful producer passes", () =>
  expect(shell(block("BINDING"), binding).status).toBe(0));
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
])("rejects invalid producer binding %j", (change) => {
  expect(shell(block("BINDING"), { ...binding, ...change }).status).not.toBe(0);
});
function registryStub(root) {
  writeFileSync(
    join(root, "regctl"),
    `#!/bin/bash
set -eu
case "$1 $2" in
  'image import') test -f "$4" ;;
  'manifest head') printf '%s\\n' "$ACTUAL_DIGEST" ;;
  'registry login') cat >/dev/null ;;
  'tag ls') printf '%s\\n' "$TAGS" ;;
  'image copy') test "$3" = "ocidir://$RUNNER_TEMP/layout@$MANIFEST"; touch "$RUNNER_TEMP/copied" ;;
  *) exit 1 ;;
esac
`,
    { mode: 0o755 },
  );
}
test.each(["matching", "checksum mismatch", "manifest mismatch"])(
  "archive verification: %s",
  (scenario) => {
    const root = scratch();
    registryStub(root);
    writeFileSync(join(root, "image.tar"), "synthetic archive");
    const checksum = createHash("sha256").update("synthetic archive").digest("hex");
    const result = shell(
      block("ARCHIVE"),
      {
        PATH: `${root}:/usr/bin:/bin`,
        RUNNER_TEMP: root,
        MANIFEST: digest,
        ACTUAL_DIGEST: scenario === "manifest mismatch" ? `sha256:${"e".repeat(64)}` : digest,
        CHECKSUM: scenario === "checksum mismatch" ? "f".repeat(64) : checksum,
      },
      root,
    );
    expect(result.status === 0).toBe(scenario === "matching");
  },
);
test.each(["empty", "identical", "conflict"])("publication with %s repository", (scenario) => {
  const root = scratch();
  registryStub(root);
  const result = shell(
    block("PUBLISH"),
    {
      PATH: `${root}:/usr/bin:/bin`,
      RUNNER_TEMP: root,
      MANIFEST: digest,
      SOURCE: sha,
      DOCKERHUB_USERNAME: "example",
      DOCKERHUB_TOKEN: "synthetic",
      TAGS: scenario === "empty" ? "null" : JSON.stringify([`sha-${sha}`]),
      ACTUAL_DIGEST: scenario === "conflict" ? `sha256:${"e".repeat(64)}` : digest,
    },
    root,
  );
  expect(result.status === 0, result.stderr).toBe(scenario !== "conflict");
  expect(readdirSync(root).includes("copied")).toBe(scenario === "empty");
  expect(readdirSync(root).some((name) => name.startsWith("auth."))).toBe(false);
});
test.each(["valid", "extra", "metadata", "duplicate", "link", "optimized extra"])(
  "packed package: %s",
  (scenario) => {
    const root = scratch();
    const archive = join(root, "gateway.tgz");
    const manifest = readFileSync("apps/gateway/package.json", "utf8");
    const fixture = spawnSync(
      "python3",
      [
        "-c",
        `
import io, json, sys, tarfile
manifest = json.loads(sys.argv[2])
if sys.argv[3] == 'metadata': manifest['version'] = '9.9.9'
entries = [('package/package.json', json.dumps(manifest)), ('package/dist/index.mjs', 'export {};')]
if sys.argv[3] in ('extra', 'optimized extra'): entries.append(('package/extra.txt', 'extra'))
if sys.argv[3] == 'duplicate': entries.append(entries[0])
with tarfile.open(sys.argv[1], 'w:gz') as archive:
 for name, value in entries:
  member = tarfile.TarInfo(name); data = value.encode(); member.size = len(data)
  if sys.argv[3] == 'link' and name.endswith('index.mjs'):
   member.type = tarfile.SYMTYPE; member.linkname = 'other'; member.size = 0
  archive.addfile(member, io.BytesIO(data))
`,
        archive,
        manifest,
        scenario,
      ],
      { encoding: "utf8" },
    );
    expect(fixture.status).toBe(0);
    const script = readFileSync("scripts/package.sh", "utf8")
      .split("<<'PY'\n")[1]
      ?.split("\nPY")[0];
    const context = join(root, "context");
    const result = spawnSync(
      "python3",
      [
        "-c",
        script ?? "",
        archive,
        context,
        sha,
        "apps/gateway/package.json",
        "apps/gateway/Dockerfile",
      ],
      {
        encoding: "utf8",
        env: { PATH: "/usr/bin:/bin", PYTHONOPTIMIZE: scenario === "optimized extra" ? "1" : "0" },
      },
    );
    expect(result.status === 0).toBe(scenario === "valid");
    if (scenario === "valid") {
      expect(readdirSync(context).sort()).toEqual(["Dockerfile", "index.mjs"]);
      expect(readFileSync(join(context, "Dockerfile"), "utf8")).toContain(sha);
    }
  },
);

test.each([
  "classic",
  "containerd",
  "containerd config identity",
  "mismatch",
  "swapped",
  "missing",
  "duplicate",
  "ambiguous",
  "link",
  "container mismatch",
])("smoke verifies config before execution: %s", (scenario) => {
  const root = scratch();
  const config = `sha256:${createHash("sha256").update("synthetic config").digest("hex")}`;
  const candidate = scenario === "classic" ? config : digest;
  const fixture = spawnSync(
    "python3",
    [
      "-c",
      `
import io, json, sys, tarfile
scenario = sys.argv[2]
entries = [{"Config": "config.json"}]
if scenario == "ambiguous": entries *= 2
with tarfile.open(sys.argv[1], "w") as archive:
 for name, value in [("manifest.json", json.dumps(entries)), ("config.json", "swapped" if scenario in ("mismatch", "swapped") else "synthetic config")]:
  if scenario == "missing" and name == "config.json": continue
  member = tarfile.TarInfo(name); data = value.encode(); member.size = len(data)
  if scenario == "link" and name == "config.json":
   member.type = tarfile.SYMTYPE; member.linkname = "other"; member.size = 0
  archive.addfile(member, io.BytesIO(data))
  if scenario == "duplicate": archive.addfile(member, io.BytesIO(data))
`,
      join(root, "saved.tar"),
      scenario,
    ],
    { encoding: "utf8" },
  );
  expect(fixture.status).toBe(0);
  writeFileSync(
    join(root, "regctl"),
    `#!/bin/bash
case "$1 $2" in
 'manifest head') echo '${digest}';;
 'image export') touch "$4";;
 *) exit 1;;
esac
`,
    { mode: 0o755 },
  );
  writeFileSync(
    join(root, "docker"),
    `#!/bin/bash
set -eu
case "$1 $2" in
 'load --input') exit 0;;
 'image inspect') echo '${candidate}';;
 'image save') test "$3" = --output; test "$5" = '${candidate}'; cp '${root}/saved.tar' "$4";;
 'run --pull=never') touch '${root}/ran'; test "\${!#}" = '${candidate}'; echo synthetic-container;;
 'inspect --format') echo '${scenario === "container mismatch" ? `sha256:${"f".repeat(64)}` : scenario === "containerd config identity" ? config : candidate}';;
 'port synthetic-container') echo '127.0.0.1:12345';;
 'rm -f') exit 0;;
 *) exit 1;;
esac
`,
    { mode: 0o755 },
  );
  writeFileSync(
    join(root, "curl"),
    `#!/bin/bash
if [[ "$*" == *healthz* ]]; then printf ok > "\${!#}"; else printf '${sha}' > "\${!#}"; fi
`,
    { mode: 0o755 },
  );
  const actual = shell(
    `set -- 'ocidir://synthetic@${digest}' '${digest}' '${sha}' '${config}'\n${readFileSync("scripts/smoke.sh", "utf8")}`,
    { PATH: `${root}:/usr/bin:/bin` },
  );
  const accepted = ["classic", "containerd", "containerd config identity"].includes(scenario);
  expect(actual.status === 0, actual.stderr).toBe(accepted);
  expect(readdirSync(root).includes("ran")).toBe(accepted || scenario === "container mismatch");
});

test.each(["unchanged", "import swap", "smoke swap"])(
  "producer archive continuity: %s",
  (scenario) => {
    const root = scratch();
    writeFileSync(join(root, "image.tar"), "approved archive");
    const code = block("SMOKE")
      .replace('bash scripts/bootstrap-regctl.sh "$RUNNER_TEMP/regctl"', ":")
      .replace(
        /bash scripts\/smoke.sh[^\n]+/,
        scenario === "smoke swap" ? "printf swapped > image.tar" : ":",
      );
    writeFileSync(
      join(root, "regctl"),
      `#!/bin/bash
case "$1 $2" in
 'image import') ${scenario === "import swap" ? "printf swapped > image.tar" : ":"};;
 'manifest head') echo '${digest}';;
 'manifest get') echo '{"mediaType":"application/vnd.oci.image.manifest.v1+json","config":{"digest":"${digest}"}}';;
 *) exit 1;;
esac
`,
      { mode: 0o755 },
    );
    const result = shell(
      code,
      {
        PATH: `${root}:/usr/bin:/bin`,
        RUNNER_TEMP: root,
        SOURCE: sha,
        GITHUB_OUTPUT: join(root, "output"),
      },
      root,
    );
    expect(result.status === 0, result.stderr).toBe(scenario === "unchanged");
  },
);

test("Buildx checksum failure prevents any execution", () => {
  const root = scratch();
  writeFileSync(
    join(root, "curl"),
    '#!/bin/bash\nprintf "#!/bin/bash\\ntouch executed\\n" > "${!#}"\n',
    { mode: 0o755 },
  );
  const result = shell(block("BUILDX"), { PATH: `${root}:/usr/bin:/bin`, RUNNER_TEMP: root }, root);
  expect(result.status).not.toBe(0);
  expect(readdirSync(root)).not.toContain("executed");
  const workflow = readFileSync(".github/workflows/delivery.yml", "utf8");
  expect(workflow).not.toContain("docker buildx");
  expect(workflow).toContain('"$buildx" create');
  expect(workflow).toContain('"$buildx" build');
  expect(workflow).toContain("9426a15411f35f635afef3f5d3bae53155c3e30d26dee430cc968e13d34be49f");
});

test("workflow passes approved manifest config to smoke before handoff", () => {
  const code = block("SMOKE");
  expect(code).toContain('print(manifest["config"]["digest"])');
  expect(code).toContain(
    'bash scripts/smoke.sh "ocidir://$RUNNER_TEMP/layout@$manifest" "$manifest" "$SOURCE" "$config"',
  );
  expect(code.indexOf("checksum=$(sha256sum image.tar")).toBeLessThan(
    code.indexOf("regctl image import"),
  );
  expect(code).toContain('echo "checksum=$checksum"');
});
