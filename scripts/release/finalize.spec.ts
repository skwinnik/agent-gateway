import { afterEach, expect, test, vi } from "vite-plus/test";
import { finalize } from "./finalize.ts";
import { refresh as refreshProposal } from "./proposal.ts";
import type { GitHub, PullRequest } from "release-please";
import { readFileSync } from "node:fs";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

test("resumes a created release, repairs labels and refreshes current main", async () => {
  vi.stubEnv("GITHUB_REPOSITORY", "test/product");
  vi.stubEnv("GH_TOKEN", "fixture");
  const sha = "a".repeat(40);
  const tags = new Map<string, unknown>();
  const releases = new Map<string, unknown>();
  const labels = new Set(["autorelease: pending"]);
  let fail = true;
  vi.stubGlobal(
    "fetch",
    async (url: string, { method, body }: { method: string; body: string }) => {
      const path = new URL(url).pathname.split("/product/")[1];
      if (method === "GET") {
        const value = tags.get(path) ?? releases.get(path);
        return value ? Response.json(value) : new Response(null, { status: 404 });
      }
      const data = body ? JSON.parse(body) : {};
      if (path === "git/refs") {
        expect(tags.size).toBe(0);
        tags.set("git/ref/tags/v0.2.3", { object: { type: "commit", sha: data.sha } });
      } else if (path === "releases") {
        expect(releases.size).toBe(0);
        expect(data.target_commitish).toBe(sha);
        releases.set("releases/tags/v0.2.3", data);
        if (fail) {
          fail = false;
          return new Response(null, { status: 503 });
        }
      } else if (method === "DELETE") labels.delete(decodeURIComponent(path.split("/").at(-1)!));
      else labels.add(data.labels[0]);
      return Response.json(data);
    },
  );
  const next = vi.fn((pr: PullRequest) => pr);
  const main = {
    repository: { owner: "test", repo: "product", defaultBranch: "main" },
    getFileJson(path: string) {
      return path === ".release-please-manifest.json"
        ? { ".": "0.2.3" }
        : JSON.parse(readFileSync(path, "utf8"));
    },
    async *releaseIterator() {
      yield { tagName: "v0.2.3", sha };
    },
    async *mergeCommitIterator() {
      yield {
        sha: "b".repeat(40),
        message: "feat: landed during publication",
        files: ["README.md"],
      };
      yield { sha, message: "chore(main): release 0.2.3", files: ["CHANGELOG.md"] };
    },
    async *pullRequestIterator() {
      yield* [];
    },
    createPullRequest: next,
  } as unknown as GitHub;
  const refresh = vi.fn(async () => {
    expect([...labels]).toEqual(["autorelease: tagged"]);
    if (!next.mock.calls.length) await refreshProposal(main);
  });
  const run = () => finalize(sha, "0.2.3", 5, "Reviewed changes", refresh);
  await expect(run()).rejects.toThrow("503");
  expect(refresh).not.toHaveBeenCalled();
  await run();
  await run();
  expect(tags.size).toBe(1);
  expect(releases.size).toBe(1);
  expect(refresh).toHaveBeenCalledTimes(2);
  expect(next.mock.calls[0][0].title).toBe("chore(main): release 0.3.0");
  expect(next.mock.calls[0][0].body).toContain("landed during publication");
  await expect(finalize("b".repeat(40), "0.2.3", 5, "Reviewed changes", refresh)).rejects.toThrow(
    "Conflicting Git tag",
  );
  await expect(finalize(sha, "0.2.3", 5, "Other notes", refresh)).rejects.toThrow(
    "Conflicting GitHub Release",
  );
});
