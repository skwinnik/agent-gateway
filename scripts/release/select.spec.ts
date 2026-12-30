import { expect, test } from "vite-plus/test";
import { select, type Merge } from "./select.ts";

const sha = "a".repeat(40);
const repository = "org/product";
const bot = "releaser[bot]";
const before = {
  version: "0.2.0",
  gateway: "0.2.0",
  daemon: "0.2.0",
  record: "0.2.0",
  changelog: "# Changelog\n\n## 0.2.0\n\nEarlier notes",
};
const event: Merge = {
  sha,
  repository,
  bot,
  run: "42",
  message: "docs: explain setup",
  pr: {
    number: 4,
    title: "docs: explain setup",
    body: "",
    merged_at: "today",
    merge_commit_sha: sha,
    base: { ref: "main", repo: { full_name: repository } },
    head: { ref: "update", sha, repo: { full_name: repository } },
    user: { type: "User", login: "alice" },
  },
  before,
  after: before,
  files: ["README.md"],
  tree: sha,
};
const title = "chore(main): release 0.3.0";
const release: Merge = {
  ...event,
  message: title + " (#4)",
  reviewedTree: sha,
  pr: {
    ...event.pr,
    title,
    head: { ...event.pr.head, ref: "release-please--branches--main" },
    user: { login: bot, type: "Bot" },
  },
  files: [
    ".release-please-manifest.json",
    "CHANGELOG.md",
    "apps/daemon/package.json",
    "apps/gateway/package.json",
    "version.txt",
  ],
  after: {
    version: "0.3.0",
    gateway: "0.3.0",
    daemon: "0.3.0",
    record: "0.3.0",
    changelog: "# Changelog\n\n## [0.3.0](url)\n\nNew routes\n\n## 0.2.0\n\nEarlier notes",
  },
};

test("ordinary merges produce distinct canaries and retries preserve identity", () => {
  const original = select(event);
  expect(original).toMatchObject({ sha, channel: "canary", version: "0.2.1-canary.42" });
  const next = "b".repeat(40);
  expect(
    select({ ...event, run: "43", sha: next, pr: { ...event.pr, merge_commit_sha: next } }).version,
  ).toBe("0.2.1-canary.43");
  expect(select(event)).toEqual(original);
  expect(() => select({ ...event, run: "1".repeat(60) })).toThrow(/length/);
});

test("only the approved PR produces a stable release even after relabeling", () => {
  for (const labels of [["autorelease: pending"], ["autorelease: tagged"], []]) {
    const pr = { ...release.pr, labels };
    expect(select({ ...release, pr })).toMatchObject({
      channel: "stable",
      version: "0.3.0",
      notes: "New routes",
      sha,
    });
  }
});

test.each(["before", "after"] as const)("validates the stable base in %s", (key) => {
  for (const change of [
    { daemon: "0.1.0" },
    { gateway: "0.1.0" },
    { record: "0.1.0" },
    { version: "0.1.0" },
    { changelog: "" },
    { changelog: "## 0.2.0\n\n## 0.1.0\n\nOlder notes" },
    { changelog: "## 0.1.0\n\nStale notes" },
  ]) {
    expect(() => select({ ...event, [key]: { ...before, ...change } })).toThrow(
      /Inconsistent product versions|Missing approved changelog entry/,
    );
  }
});

test.each(["0.3.0", "0.3.1"])("rejects release 0.3.0 after %s", (version) => {
  const parent = {
    version,
    gateway: version,
    daemon: version,
    record: version,
    changelog: "## " + version + "\n\nEarlier notes",
  };
  expect(() => select({ ...release, before: parent })).toThrow("Unexpected stable version");
});

test("rejects spoofed, stale, or inconsistent inputs", () => {
  for (const input of [
    { ...event, pr: { ...event.pr, title }, message: title },
    { ...event, after: release.after },
    { ...event, pr: { ...event.pr, merged_at: null } },
    { ...event, sha: "f".repeat(40) },
    { ...event, pr: { ...event.pr, body: "BREAKING CHANGE: remove field" } },
    { ...release, reviewedTree: "different" },
    { ...release, pr: { ...release.pr, head: { ...release.pr.head, repo: null } } },
    { ...release, files: [...release.files, "other"] },
    ...["daemon", "gateway", "version", "record", "changelog"].map((key) => ({
      ...release,
      after: { ...release.after, [key]: "0.2.0" },
    })),
  ])
    expect(() => select(input)).toThrow();
});
