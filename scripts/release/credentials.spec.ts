import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { authenticated, settings } from "./credentials.ts";

vi.mock("node:child_process", () => ({
  spawnSync: vi.fn(() => ({ status: 0, stdout: Buffer.alloc(0) })),
}));

const vars = {
  GITHUB_ACTIONS: "true",
  GITHUB_EVENT_NAME: "push",
  GITHUB_REF: "refs/heads/main",
  GITHUB_REPOSITORY: "skwinnik/agent-gateway",
  GITHUB_REPOSITORY_ID: "1",
  GITHUB_REPOSITORY_OWNER_ID: "2",
  GITHUB_RUN_ATTEMPT: "1",
  GITHUB_RUN_ID: "42",
  GITHUB_SERVER_URL: "https://github.com",
  GITHUB_SHA: "a".repeat(40),
  GITHUB_WORKFLOW_REF: "skwinnik/agent-gateway/.github/workflows/release.yml@refs/heads/main",
  RUNNER_ENVIRONMENT: "github-hosted",
  ACTIONS_ID_TOKEN_REQUEST_URL: "https://example.com/oidc",
  ACTIONS_ID_TOKEN_REQUEST_TOKEN: "oidc-private",
  DOCKER_NAMESPACE: "example",
  DOCKER_USERNAME: "ci",
  DOCKER_TOKEN: "docker-private",
};

beforeEach(() => {
  for (const [name, value] of Object.entries(vars)) vi.stubEnv(name, value);
  vi.stubEnv("NPM_TOKEN", undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

test("missing settings stop before registry writes", async () => {
  expect(settings().namespace).toBe("example");
  for (const [name, value] of Object.entries(vars)) {
    vi.stubEnv(name, "");
    const write = vi.fn();
    await expect(authenticated(write)).rejects.toThrow();
    expect(write).not.toHaveBeenCalled();
    vi.stubEnv(name, value);
  }
  expect(spawnSync).not.toHaveBeenCalled();
});

test("only npm receives the Actions identity and only Docker login receives the password", async () => {
  vi.stubEnv("NODE_AUTH_TOKEN", "unused");
  vi.stubEnv("GH_TOKEN", "unrelated");
  await authenticated(async (_, command) => {
    command("npm", ["publish"]);
    command("npm", ["dist-tag", "ls"]);
  });
  const calls = vi.mocked(spawnSync).mock.calls;
  expect(calls.map(([tool, args]) => [tool, args?.[0]])).toEqual([
    ["skopeo", "login"],
    ["npm", "publish"],
    ["npm", "dist-tag"],
  ]);
  const login = calls[0][2]!;
  expect(login.input).toBe("docker-private\n");
  expect(login.env).toEqual({
    PATH: process.env.PATH,
    HOME: login.cwd,
    REGISTRY_AUTH_FILE: login.cwd + "/auth.json",
  });
  for (const [, , options] of calls.slice(1)) {
    expect(options?.input).toBeUndefined();
    expect(options?.env).toMatchObject({
      GITHUB_ACTIONS: "true",
      GITHUB_WORKFLOW_REF: vars.GITHUB_WORKFLOW_REF,
      GITHUB_SHA: vars.GITHUB_SHA,
      ACTIONS_ID_TOKEN_REQUEST_TOKEN: vars.ACTIONS_ID_TOKEN_REQUEST_TOKEN,
      ACTIONS_ID_TOKEN_REQUEST_URL: vars.ACTIONS_ID_TOKEN_REQUEST_URL,
    });
    for (const name of ["DOCKER_TOKEN", "NODE_AUTH_TOKEN", "GH_TOKEN", "REGISTRY_AUTH_FILE"])
      expect(options?.env).not.toHaveProperty(name);
  }
});

test("only the publication job receives registry access", () => {
  for (const file of ["pr", "verify"]) {
    const yaml = readFileSync(".github/workflows/" + file + ".yml", "utf8");
    expect(yaml).not.toMatch(/secrets\.|NPM_TOKEN|DOCKER_TOKEN|contents: write|id-token: write/);
  }
  const release = readFileSync(".github/workflows/release.yml", "utf8");
  expect(release).not.toMatch(/NPM_TOKEN|NODE_AUTH_TOKEN/);
  const [before, jobs] = release.split("\n  publish:\n");
  const [publish, after] = jobs.split("\n  finalize:\n");
  expect(before + after).not.toMatch(/id-token: write|DOCKER_TOKEN/);
  expect(publish).toContain("id-token: write");
  expect(publish).toContain("environment: publication");
  const dockerfile = readFileSync("Dockerfile", "utf8");
  expect(dockerfile).not.toMatch(/TOKEN|PASSWORD|COPY \./);
});
