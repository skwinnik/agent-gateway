import { offline } from "./offline.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { apps, npmPackages } from "./artifacts.ts";

const output = resolve(process.argv[2]);
mkdirSync(output, { recursive: true });
const projects: { name: string; version: string; private: boolean }[] = JSON.parse(
  execFileSync("pnpm", ["list", "-r", "--depth", "-1", "--json"], { encoding: "utf8" }),
);
const published = projects.filter((project) => !project.private);
assert.deepEqual(published.map(({ name }) => name).sort(), Object.values(npmPackages).sort());
const version = published[0].version;
assert.equal(published[1].version, version);

const dir = mkdtempSync("/tmp/ag-pack-");
try {
  for (const app of apps) {
    const name = npmPackages[app];
    const file = join(output, app + ".tgz");
    const path = join("apps", app, "package.json");
    const original = readFileSync(path, "utf8");
    const pkg = JSON.parse(original);
    assert.equal(pkg.name, name);
    const sha = process.env.GITHUB_SHA;
    try {
      if (sha) {
        assert.equal(sha, execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim());
        writeFileSync(path, JSON.stringify({ ...pkg, agentGatewayCommit: sha }, null, 2) + "\n");
      }
      execFileSync("pnpm", ["--filter", name, "pack", "--ignore-scripts", "--out", file], {
        stdio: "inherit",
      });
    } finally {
      if (sha) writeFileSync(path, original);
    }
  }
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
      "--no-save",
      ...apps.map((a) => join(output, a + ".tgz")),
    ],
    { cwd: dir },
  );
  for (const app of apps) {
    const bin = join(dir, "node_modules/.bin", app === "gateway" ? app : "agent-gateway-daemon");
    const run = (arg: string) => execFileSync(bin, [arg], { cwd: dir, encoding: "utf8" }).trim();
    assert.equal(run("--version"), version);
    assert.ok(run("--help").includes(app === "gateway" ? "gateway serve" : "run|setup"));
  }
  await offline(dir);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
