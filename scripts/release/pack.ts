import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const output = resolve(process.argv[2]);
mkdirSync(output, { recursive: true });
const projects: { name: string; version: string; private: boolean }[] = JSON.parse(
  execFileSync("pnpm", ["list", "-r", "--depth", "-1", "--json"], { encoding: "utf8" }),
);
const apps = projects.filter((project) => !project.private);
assert.deepEqual(apps.map(({ name }) => name).sort(), [
  "@agent-gateway/daemon",
  "@agent-gateway/gateway",
]);
assert.equal(apps[0].version, apps[1].version);

for (const { name, version } of apps) {
  const app = name.split("/")[1];
  const file = join(output, app + ".tgz");
  const path = join("apps", app, "package.json");
  const original = readFileSync(path, "utf8");
  const sha = process.env.GITHUB_SHA;
  try {
    if (sha) {
      assert.equal(sha, execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim());
      writeFileSync(
        path,
        JSON.stringify({ ...JSON.parse(original), agentGatewayCommit: sha }, null, 2) + "\n",
      );
    }
    execFileSync("pnpm", ["--filter", name, "pack", "--out", file], { stdio: "inherit" });
  } finally {
    if (sha) writeFileSync(path, original);
  }
  const dir = mkdtempSync(join(tmpdir(), "install-"));
  try {
    execFileSync(
      "npm",
      [
        "install",
        "--cache",
        join(dir, "cache"),
        "--offline",
        "--ignore-scripts",
        "--no-audit",
        "--no-fund",
        file,
      ],
      { cwd: dir },
    );
    const bin = join(dir, "node_modules/.bin", app === "gateway" ? app : "agent-gateway-daemon");
    const run = (arg: string) => execFileSync(bin, [arg], { cwd: dir, encoding: "utf8" }).trim();
    assert.equal(run("--version"), version);
    assert.ok(run("--help").includes(app === "gateway" ? "gateway serve" : "run|setup"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
