import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { github, required } from "./github.ts";
import { refreshMain } from "./proposal.ts";
import { approvedNotes } from "./select.ts";

type Ref = { object: { type: string; sha: string } };
type Release = { tag_name: string; body: string; draft: boolean; prerelease: boolean };

export async function finalize(
  sha: string,
  version: string,
  pr: number,
  notes: string,
  refresh = refreshMain,
) {
  const tag = "v" + version;
  const refPath = "git/ref/tags/" + tag;
  const existing = await github<Ref | undefined>(refPath, "GET", undefined, true);
  if (!existing) await github("git/refs", "POST", { ref: "refs/tags/" + tag, sha });
  const ref = existing ?? (await github<Ref>(refPath));
  assert(ref.object.type === "commit" && ref.object.sha === sha, "Conflicting Git tag " + tag);
  const path = "releases/tags/" + tag;
  const release =
    (await github<Release | undefined>(path, "GET", undefined, true)) ??
    (await github<Release>("releases", "POST", {
      tag_name: tag,
      target_commitish: sha,
      name: tag,
      body: notes,
      draft: false,
      prerelease: false,
    }));
  assert(
    release.tag_name === tag && release.body === notes && !release.draft && !release.prerelease,
    "Conflicting GitHub Release " + tag,
  );
  const labels = "issues/" + pr + "/labels";
  await github(labels, "POST", { labels: ["autorelease: tagged"] });
  await github(
    labels + "/" + encodeURIComponent("autorelease: pending"),
    "DELETE",
    undefined,
    true,
  );
  await refresh();
}

if (import.meta.main) {
  const version = required("VERSION");
  const sha = required("GITHUB_SHA");
  assert.equal(execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(), sha);
  await finalize(
    sha,
    version,
    Number(required("RELEASE_PR")),
    approvedNotes(readFileSync("CHANGELOG.md", "utf8"), version),
  );
}
