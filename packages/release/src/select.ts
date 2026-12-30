import assert from "node:assert/strict";
import { gt, inc, valid } from "semver";

export type Source = {
  gateway: string;
  daemon: string;
  record?: string;
  version: string;
  changelog: string;
};
export type Pull = {
  number: number;
  title: string;
  merged_at: string | null;
  merge_commit_sha: string;
  base: { ref: string; repo: { full_name: string } };
  head: { ref: string; sha: string; repo: { full_name: string } | null };
  user: { login: string; type: string };
  body: string | null;
};

export type Merge = {
  sha: string;
  repository: string;
  bot: string;
  run: string;
  message: string;
  pr: Pull;
  before: Source;
  after: Source;
  files: string[];
  tree: string;
  reviewedTree?: string;
};

function check(source: Source) {
  const { version, gateway, daemon, record } = source;
  assert(/^\d+\.\d+\.\d+$/.test(version) && valid(version) === version, "Invalid stable version");
  assert(
    gateway === version && daemon === version && (record === undefined || record === version),
    "Inconsistent product versions",
  );
}

export function select(event: Merge) {
  const { sha, repository, bot, run, pr, message, before, after, files } = event;
  assert(/^[a-f0-9]{40}$/.test(sha) && /^[1-9]\d*$/.test(run), "Invalid source or workflow number");
  assert(
    pr.merged_at &&
      pr.merge_commit_sha === sha &&
      pr.base.ref === "main" &&
      pr.base.repo.full_name === repository,
    "Expected a merged PR for the event SHA",
  );
  const subject = message.split("\n")[0];
  assert(subject === pr.title || subject === pr.title + ` (#${pr.number})`, "Squash title changed");
  if (/^BREAKING[ -]CHANGE:/m.test(pr.body ?? "") && !/!: /.test(subject))
    assert(/^BREAKING[ -]CHANGE:/m.test(message), "Missing breaking change footer");
  check(before);
  check(after);
  const identity = { sha, pr: pr.number };
  const releaseBranch = pr.head.ref === "release-please--branches--main";
  if (releaseBranch || /^chore(?:\(main\))?: release\s+v?\d/.test(pr.title)) {
    const { version, record, changelog } = after;
    assert(
      bot &&
        pr.user.login === bot &&
        pr.user.type === "Bot" &&
        releaseBranch &&
        pr.head.repo?.full_name === repository,
      "Unverified Release PR",
    );
    assert(
      event.tree && event.tree === event.reviewedTree,
      "Release tree differs from reviewed PR",
    );
    assert(
      pr.title === "chore(main): release " + version && record === version,
      "Unapproved release version",
    );
    assert(
      before.record ? gt(version, before.version) : version === "0.1.0",
      "Unexpected stable version",
    );
    const allowed = [
      "version.txt",
      ".release-please-manifest.json",
      "CHANGELOG.md",
      "apps/daemon/package.json",
      "apps/gateway/package.json",
    ];
    assert(
      files.every((file) => allowed.includes(file)) &&
        files.includes("CHANGELOG.md") &&
        files.includes(".release-please-manifest.json"),
      "Unexpected release diff",
    );
    assert(changelog !== before.changelog, "Unchanged changelog");
    const notes = approvedNotes(changelog, version);
    return { ...identity, channel: "stable" as const, version, notes };
  }
  assert(
    before.version === after.version &&
      before.record === after.record &&
      before.changelog === after.changelog,
    "Unexpected release metadata change",
  );
  const patch = inc(after.version, "patch");
  const version = patch + "-canary." + run;
  assert(
    patch && version.length <= 64 && valid(version) === version,
    "Invalid canary version or registration length",
  );
  return { ...identity, channel: "canary" as const, version, notes: "" };
}

export type Selection = ReturnType<typeof select>;

export function approvedNotes(changelog: string, version: string) {
  const [entry] = changelog
    .split(/(?=^###? v?\[?\d+\.\d+\.\d+)/m)
    .filter((part) => /^###? v?\[?\d/.test(part));
  const [title, ...lines] = (entry ?? "").split("\n");
  const notes = lines.join("\n").trim();
  assert(
    title.match(/^###? v?\[?(\d+\.\d+\.\d+)(?:\]|\s|$)/)?.[1] === version && notes,
    "Missing approved changelog entry",
  );
  return notes;
}
