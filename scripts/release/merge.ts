import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { github, required } from "./github.ts";
import { select, type Pull, type Source } from "./select.ts";

const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trimEnd();

function source(ref: string): Source {
  const paths = new Set(git("ls-tree", "-r", "--name-only", ref).split("\n"));
  const read = (file: string) => git("show", ref + ":" + file);
  const gateway = JSON.parse(read("apps/gateway/package.json")).version;
  const record = ".release-please-manifest.json";
  if (ref === process.env.GITHUB_SHA)
    assert(paths.has(record) && paths.has("version.txt"), "Missing release metadata");
  const manifest = paths.has(record) ? JSON.parse(read(record)) : {};
  assert(
    Object.keys(manifest).every((k) => k === "."),
    "Unexpected release component",
  );
  return {
    gateway,
    daemon: JSON.parse(read("apps/daemon/package.json")).version,
    record: manifest["."],
    version: paths.has("version.txt") ? read("version.txt") : gateway,
    changelog: paths.has("CHANGELOG.md") ? read("CHANGELOG.md") : "",
  };
}

export async function classify() {
  const sha = required("GITHUB_SHA");
  const event = JSON.parse(readFileSync(required("GITHUB_EVENT_PATH"), "utf8"));
  assert(
    event.ref === "refs/heads/main" && event.after === sha && git("rev-parse", "HEAD") === sha,
    "Wrong checkout",
  );
  assert.equal(git("show", "-s", "--format=%P", sha), event.before, "Expected one squash merge");
  const message = git("show", "-s", "--format=%B", sha);
  execFileSync("pnpm", ["exec", "commitlint"], {
    input: message,
    stdio: ["pipe", "inherit", "inherit"],
  });
  const pulls = await github<Pull[]>("commits/" + sha + "/pulls");
  const matches = pulls.filter(
    (p) => p.merge_commit_sha === sha && p.merged_at && p.base.ref === "main",
  );
  assert.equal(matches.length, 1, "Expected exactly one merged PR");
  const [pr] = matches;
  const release = pr.head.ref === "release-please--branches--main";
  if (release) {
    for (const app of ["gateway", "daemon"]) {
      const path = "apps/" + app + "/package.json";
      const original = JSON.parse(git("show", event.before + ":" + path));
      const approved = JSON.parse(git("show", sha + ":" + path));
      assert.deepEqual(
        approved,
        { ...original, version: approved.version },
        "Unexpected changes in " + path,
      );
    }
  }
  const reviewedTree = release
    ? (await github<{ tree: { sha: string } }>("git/commits/" + pr.head.sha)).tree.sha
    : undefined;
  const result = select({
    sha,
    repository: required("GITHUB_REPOSITORY"),
    bot: required("RELEASE_BOT"),
    run: required("GITHUB_RUN_NUMBER"),
    message,
    pr,
    before: source(event.before),
    after: source(sha),
    files: git("diff", "--name-only", event.before, sha).split("\n"),
    tree: git("rev-parse", "HEAD^{tree}"),
    reviewedTree,
  });
  const run = required("GITHUB_RUN_ID");
  const { artifacts } = await github<{ artifacts: { name: string; expired: boolean }[] }>(
    `actions/runs/${run}/artifacts?name=release-${run}`,
  );
  const saved = artifacts.find((item) => item.name === "release-" + run);
  assert(!saved?.expired, "Original release inputs expired");
  appendFileSync(
    required("GITHUB_OUTPUT"),
    `channel=${result.channel}\nversion=${result.version}\npr=${pr.number}\nsaved=${!!saved}\n`,
  );
  return result;
}

if (import.meta.main) await classify();
