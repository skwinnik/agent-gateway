import { readFileSync } from "node:fs";
import type { GitHub, PullRequest, ReleasePullRequest } from "release-please";
import { expect, test } from "vite-plus/test";
import { refresh } from "./proposal.ts";
import { approvedNotes } from "./select.ts";

function repository(base?: string) {
  const history: string[] = [];
  const files = new Map<string, string>();
  let open: PullRequest | undefined;
  function apply(updates: ReleasePullRequest["updates"]) {
    for (const { path, updater } of updates) {
      files.set(
        path,
        updater.updateContent(path === "CHANGELOG.md" ? "" : readFileSync(path, "utf8")),
      );
    }
  }
  const github = {
    repository: { owner: "test", repo: "product", defaultBranch: "main" },
    getFileJson(path: string) {
      return path === ".release-please-manifest.json"
        ? base
          ? { ".": base }
          : {}
        : JSON.parse(readFileSync(path, "utf8"));
    },
    async *releaseIterator() {
      if (base) yield { tagName: "v" + base, sha: "stable" };
    },
    async *tagIterator() {
      yield* [];
    },
    async *mergeCommitIterator() {
      for (const [index, message] of history.entries()) {
        yield { message, sha: String(index + 1).repeat(40), files: ["apps/gateway/src/index.ts"] };
      }
      if (base) yield { message: "chore(main): release " + base, sha: "stable", files: [] };
    },
    async *pullRequestIterator(_: string, state: string) {
      if (open && state === "OPEN") yield open;
    },
    createPullRequest(
      pr: PullRequest,
      _: string,
      _message: string,
      updates: ReleasePullRequest["updates"],
    ) {
      expect(open).toBeUndefined();
      apply(updates);
      return (open = { ...pr, number: 17 });
    },
    updatePullRequest(number: number, pr: ReleasePullRequest) {
      expect(number).toBe(open?.number);
      apply(pr.updates);
      return (open = { ...open!, title: pr.title.toString(), body: pr.body.toString() });
    },
  } as unknown as GitHub;
  return {
    files,
    async merge(...messages: string[]) {
      history.unshift(...messages);
      await refresh(github);
      return open;
    },
  };
}

test("a gateway fix and then a feature update the same product PR", async () => {
  const repo = repository("0.2.0");
  for (const [msg, version] of [
    ["fix: retry registration", "0.2.1"],
    ["feat: add routes", "0.3.0"],
  ]) {
    const pr = await repo.merge(msg);
    expect(pr).toMatchObject({
      number: 17,
      title: "chore(main): release " + version,
      headBranchName: "release-please--branches--main",
    });
    for (const app of ["gateway", "daemon"])
      expect(JSON.parse(repo.files.get("apps/" + app + "/package.json")!).version).toBe(version);
    expect(repo.files.get("version.txt")?.trim()).toBe(version);
    expect(JSON.parse(repo.files.get(".release-please-manifest.json")!)).toEqual({ ".": version });
    expect(repo.files.get("CHANGELOG.md")).toContain("retry registration");
  }
  expect(repo.files.get("CHANGELOG.md")).toContain("add routes");
});

test("maintenance alone does not propose a release", async () => {
  const repo = repository("0.3.2");
  expect(
    await repo.merge(
      ...["build", "chore", "ci", "docs", "refactor", "style", "test"].map(
        (type) => type + ": update files",
      ),
    ),
  ).toBeUndefined();
  expect(repo.files.size).toBe(0);
});

test.each([
  [undefined, "feat: first release", "0.1.0", "first release"],
  ["0.2.0", "fix: correct retry", "0.2.1", "Bug fixes"],
  ["0.2.0", "perf: reduce retries", "0.2.1", "Performance"],
  ["0.2.0", "revert: restore retries", "0.2.1", "Reverts"],
  ["0.2.0", "feat: add routes", "0.3.0", "Features"],
  ["0.3.2", "refactor!: change format", "0.4.0", "change format"],
  ["0.3.2", "ci: change output\n\nBREAKING CHANGE: remove field", "0.4.0", "remove field"],
  ["1.3.2", "fix!: change format", "2.0.0", "change format"],
  ["1.3.2", "feat: change output\n\nBREAKING CHANGE: remove field", "2.0.0", "remove field"],
  ["0.3.2", "chore: promote product\n\nRelease-As: 1.0.0", "1.0.0", "promote product"],
] as const)("proposes from %s for %s", async (base, message, version, expected) => {
  const repo = repository(base);
  const pr = await repo.merge(message);
  expect(pr?.title).toBe("chore(main): release " + version);
  const notes = repo.files.get("CHANGELOG.md");
  expect(notes).toContain(version);
  expect(notes).toContain(expected);
  expect(approvedNotes(notes!, version)).toContain(expected);
  if (message.includes("!:") || message.includes("BREAKING CHANGE:"))
    expect(notes).toContain("BREAKING CHANGE");
});
