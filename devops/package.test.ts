import { afterEach, expect, test } from "vite-plus/test";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { packageWorkspace } from "./package-context.ts";

function version(name: string): string {
  const value: unknown = JSON.parse(readFileSync(`packages/${name}/package.json`, "utf8"));
  if (
    typeof value !== "object" ||
    value === null ||
    !("version" in value) ||
    typeof value.version !== "string"
  )
    throw new Error("Missing package version");
  return value.version;
}

const roots: string[] = [];
const scratch = () => {
  const root = mkdtempSync(join(tmpdir(), "delivery-package-"));
  roots.push(root);
  return root;
};
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));
const sha = "a".repeat(40);
function expectedBundle(): Buffer {
  const gateway = resolve("apps/gateway/node_modules");
  const pkijs = dirname(realpathSync(join(gateway, "pkijs")));
  const asn1js = dirname(realpathSync(join(gateway, "asn1js")));
  let bundle = readFileSync("devops/fixtures/minimal-bundle.txt", "utf8");
  for (const [name, path] of [
    ["ws", join(gateway, "ws/LICENSE")],
    ["jose", join(gateway, "jose/LICENSE.md")],
    ["http-message-sig", join(gateway, "http-message-sig/LICENSE")],
    ["structured-headers", join(gateway, "structured-headers/LICENSE")],
    ["pkijs", join(pkijs, "pkijs/LICENSE")],
    ["asn1js", join(asn1js, "asn1js/LICENSE")],
    ["@noble/hashes", join(pkijs, "@noble/hashes/LICENSE")],
    ["@peculiar/utils", join(pkijs, "@peculiar/utils/LICENSE")],
    ["bytestreamjs", join(pkijs, "bytestreamjs/LICENSE")],
  ])
    bundle += `/*! ${name} LICENSE\n${readFileSync(path, "utf8").replaceAll("\r\n", "\n").replaceAll("\n    ", "\n").replaceAll("\n  ", "\n")}\n*/\n`;
  return Buffer.from(bundle);
}
const cases = [
  "valid",
  "extra",
  "metadata",
  "duplicate",
  "link",
  "missing manifest",
  "missing bundle",
  "missing dependency",
  "wrong dependency",
  "missing storage",
  "wrong storage",
  "unrewritten storage",
  "hardlink",
  "unknown dependency",
  "unknown field",
  "unrewritten",
  "duplicate json",
  "numeric boolean",
  "missing admin-ui",
  "wrong admin-ui",
  "unrewritten admin-ui",
  "missing jose",
  "wrong jose",
  "range jose",
  "missing http-message-sig",
  "wrong http-message-sig",
  "range http-message-sig",
  "missing structured-headers",
  "wrong structured-headers",
  "range structured-headers",
  "missing pkijs",
  "wrong pkijs",
  "missing asn1js",
  "wrong asn1js",
  "missing notices",
  "missing ws notice",
  "altered ws notice",
  "missing ws",
  "wrong ws",
  "range ws",
  "source missing ws",
  "source wrong ws",
  "source range ws",
  "dependencies",
  "optionalDependencies",
  "peerDependencies",
  "nested duplicate json",
  "string boolean",
  "array object",
  "object array",
  "null metadata",
  "duplicate bundle",
  "manifest link",
  "manifest hardlink",
  "source missing dependency",
  "source wrong dependency",
  "source missing storage",
  "source wrong storage",
  "source missing admin-ui",
  "source wrong admin-ui",
  "source missing jose",
  "source wrong jose",
  "source range jose",
  "source missing http-message-sig",
  "source wrong http-message-sig",
  "source range http-message-sig",
  "source missing structured-headers",
  "source wrong structured-headers",
  "source range structured-headers",
  "source missing pkijs",
  "source wrong pkijs",
  "source missing asn1js",
  "source wrong asn1js",
  "source unknown dependency",
  "source dependencies",
  "source optionalDependencies",
  "source peerDependencies",
];

function fixture(root: string, scenario: string): string {
  const archive = join(root, "gateway.tgz");
  const result = spawnSync(
    "/usr/bin/python3",
    [
      "-I",
      "devops/package-fixture.py",
      archive,
      readFileSync("apps/gateway/package.json", "utf8"),
      scenario,
      ...["gateway-probes", "process-storage", "admin-ui"].map(version),
    ],
    { encoding: "utf8" },
  );
  expect(result.status, result.stderr).toBe(0);
  return archive;
}

test.each(cases.flatMap((scenario) => ["0", "1"].map((optimized) => ({ scenario, optimized }))))(
  "packed metadata and archive $scenario with optimization $optimized",
  ({ scenario, optimized }) => {
    const root = scratch();
    const archive = fixture(root, scenario);
    const context = join(root, "context");
    const result = spawnSync(
      "/usr/bin/python3",
      [
        "-I",
        ...(optimized === "1" ? ["-O"] : []),
        "devops/package.py",
        archive,
        context,
        sha,
        scenario.startsWith("source ") ? join(root, "source.json") : "apps/gateway/package.json",
        "apps/gateway/Dockerfile",
      ],
      { encoding: "utf8", env: { PATH: "/usr/bin:/bin", PYTHONOPTIMIZE: optimized } },
    );
    expect(result.status === 0, result.stderr).toBe(scenario === "valid");
    if (scenario === "valid") {
      expect(readdirSync(context).sort()).toEqual(["Dockerfile", "index.mjs"]);
      expect(readFileSync(join(context, "index.mjs"))).toEqual(expectedBundle());
      expect(readFileSync(join(context, "Dockerfile"), "utf8")).toBe(
        readFileSync("apps/gateway/Dockerfile", "utf8").replaceAll("__REVISION__", sha),
      );
    } else {
      expect(readdirSync(root)).not.toContain("context");
    }
  },
);

test.each([
  "default",
  "retained",
  "failed",
  "failed-retain",
  "nonfresh",
  "linked",
  "existing-link",
  "parent-link",
])("package command context $scenario", (scenario) => {
  const root = scratch();
  const archive = fixture(root, scenario.startsWith("failed") ? "extra" : "valid");
  const bin = join(root, "bin");
  const context =
    scenario === "parent-link" ? join(root, "linked-parent", "context") : join(root, "context");
  const mkdir = spawnSync("mkdir", [bin]);
  expect(mkdir.status).toBe(0);
  symlinkSync(resolve("devops/package-pack-fixture.sh"), join(bin, "pnpm"));
  if (scenario === "nonfresh") expect(spawnSync("mkdir", [context]).status).toBe(0);
  if (scenario === "linked") symlinkSync(join(root, "outside"), context);
  if (scenario === "existing-link") {
    mkdirSync(join(root, "outside"));
    writeFileSync(join(root, "outside", "keep"), "not owned");
    symlinkSync(join(root, "outside"), context);
  }
  if (scenario === "parent-link") symlinkSync(root, join(root, "linked-parent"));
  const result = spawnSync(
    "bash",
    [
      "devops/package.sh",
      context,
      ...(["retained", "failed-retain"].includes(scenario) ? ["--keep-context"] : []),
    ],
    {
      encoding: "utf8",
      env: { PATH: `${bin}:/usr/bin:/bin`, PACKAGE_FIXTURE_ARCHIVE: archive },
    },
  );
  expect(result.status === 0, result.stderr).toBe(scenario === "default");
  expect(readdirSync(root).includes("context")).toBe(
    scenario === "default" ||
      scenario === "nonfresh" ||
      scenario === "linked" ||
      scenario === "existing-link",
  );
  if (scenario === "existing-link")
    expect(readFileSync(join(root, "outside", "keep"), "utf8")).toBe("not owned");
});

test("accepted package bytes are copied without transformation", () => {
  const root = scratch();
  const archive = fixture(root, "valid");
  const context = join(root, "context");
  const result = spawnSync("/usr/bin/python3", [
    "-I",
    "devops/package.py",
    archive,
    context,
    sha,
    "apps/gateway/package.json",
    "apps/gateway/Dockerfile",
  ]);
  expect(result.status).toBe(0);
  expect(
    createHash("sha256")
      .update(readFileSync(join(context, "index.mjs")))
      .digest("hex"),
  ).toBe(createHash("sha256").update(expectedBundle()).digest("hex"));
});

test.each([false, true])("acceptance helper owns context lifetime, keep=%s", (keep) => {
  for (const success of [false, true]) {
    const workspace = packageWorkspace(keep ? ["--keep-context"] : []);
    roots.push(dirname(workspace.context));
    mkdirSync(workspace.context);
    mkdirSync(workspace.stateDir);
    writeFileSync(join(workspace.context, "index.mjs"), "synthetic accepted bytes");
    writeFileSync(join(workspace.stateDir, "state"), "synthetic state");
    const retained = workspace.finish(success);
    expect(retained).toBe(keep && success ? resolve(workspace.context) : undefined);
    expect(existsSync(workspace.context)).toBe(keep && success);
    expect(existsSync(workspace.stateDir)).toBe(false);
  }
});

test("acceptance helper rejects unknown options before creating context", () => {
  expect(() => packageWorkspace(["--unknown"])).toThrow();
  expect(() => packageWorkspace(["--keep-context", "--keep-context"])).toThrow();
});
