import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vite-plus/test";
import type { Manifest } from "./artifacts.ts";
import { finalize } from "./finalize.ts";
import { publish } from "./publish.ts";
import { registries } from "./registry.ts";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

test("the release workflow withholds finalization on timeout and resumes from matching uploads", async ({
  onTestFinished,
}) => {
  const workflow = readFileSync(".github/workflows/release.yml", "utf8");
  expect(workflow).toContain("promoted: ${{ steps.publish.outputs.promoted }}");
  expect(workflow.split("\n  finalize:\n")[1]).toMatch(
    /needs.publish.result == 'success' &&\s+needs.publish.outputs.promoted == 'true' && needs.select.outputs.channel == 'stable'/,
  );
  const dir = mkdtempSync(join(tmpdir(), "publication-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const output = join(dir, "output");
  writeFileSync(output, "");
  vi.stubEnv("GITHUB_OUTPUT", output);
  vi.stubEnv("GITHUB_REPOSITORY", "test/product");
  vi.stubEnv("GH_TOKEN", "fixture");
  const sha = "a".repeat(40);
  const version = "0.2.3";
  const manifest: Manifest = {
    sha,
    version,
    channel: "stable",
    daemon: { integrity: "daemon", digest: "daemon" },
    gateway: { integrity: "gateway", digest: "gateway" },
  };
  const command = vi.fn();
  const registry = {
    ...registries(dir, "example", command),
    tags: () => ({ latest: version }),
    digest: (app: string) => app,
  };
  let visible = false;
  const github = vi.fn();
  vi.stubGlobal("fetch", (url: string, options: RequestInit) => {
    if (url.startsWith("https://api.github.com/")) return github(url, options);
    const integrity = url.endsWith("-daemon") ? "daemon" : "gateway";
    return Response.json({
      versions: { [version]: { agentGatewayCommit: sha, dist: { integrity } } },
      "dist-tags": visible ? { latest: version } : {},
    });
  });
  vi.useFakeTimers();
  const failure = expect(publish(manifest, registry)).rejects.toThrow(
    "Timed out confirming npm latest",
  );
  await vi.advanceTimersByTimeAsync(300_000);
  await failure;
  expect(readFileSync(output, "utf8")).toBe("");
  expect(github).not.toHaveBeenCalled();

  visible = true;
  await publish(manifest, registry);
  expect(command).not.toHaveBeenCalled();
  expect(readFileSync(output, "utf8")).toBe("promoted=true\n");
  github
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(Response.json({}))
    .mockResolvedValueOnce(Response.json({ object: { type: "commit", sha } }))
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockImplementation((_url, options) => Response.json(JSON.parse(options.body ?? "{}")));
  await finalize(sha, version, 5, "Notes", vi.fn());
  expect(
    github.mock.calls
      .filter(([, options]) => options.method !== "GET")
      .map(([url]) => url.split("/product/")[1]),
  ).toEqual([
    "git/refs",
    "releases",
    "issues/5/labels",
    "issues/5/labels/autorelease%3A%20pending",
  ]);
});
