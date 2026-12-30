import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { required } from "./github.ts";

assert(
  process.env.GITHUB_ACTIONS === "true" &&
    required("GITHUB_REF") === "refs/heads/main" &&
    required("GITHUB_EVENT_NAME") === "push",
  "Stamp only main builds in Actions",
);
assert.equal(
  execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  required("GITHUB_SHA"),
);
const version = required("VERSION");
assert(/^\d+\.\d+\.\d+-canary\.\d+$/.test(version) && version.length <= 64);
for (const app of ["gateway", "daemon"]) {
  const path = "apps/" + app + "/package.json";
  const pkg = JSON.parse(readFileSync(path, "utf8"));
  writeFileSync(path, JSON.stringify({ ...pkg, version }, null, 2) + "\n");
}
