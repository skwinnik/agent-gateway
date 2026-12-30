import { afterEach, expect, test, vi } from "vite-plus/test";
import { readFileSync } from "node:fs";
import { authenticated, settings } from "./credentials.ts";

afterEach(() => vi.unstubAllEnvs());

test("missing settings stop before registry writes", async () => {
  const vars = {
    GITHUB_EVENT_NAME: "push",
    GITHUB_REF: "refs/heads/main",
    DOCKER_NAMESPACE: "example",
    DOCKER_USERNAME: "ci",
    DOCKER_TOKEN: "docker-private",
    NPM_TOKEN: "npm-private",
  };
  for (const [name, value] of Object.entries(vars)) vi.stubEnv(name, value);
  expect(settings().namespace).toBe("example");
  for (const [name, value] of Object.entries(vars)) {
    vi.stubEnv(name, "");
    const write = vi.fn();
    await expect(authenticated(write)).rejects.toThrow();
    expect(write).not.toHaveBeenCalled();
    vi.stubEnv(name, value);
  }
});
test("only the trusted release workflow receives registry secrets", () => {
  for (const file of ["pr", "verify"]) {
    const yaml = readFileSync(".github/workflows/" + file + ".yml", "utf8");
    expect(yaml).not.toMatch(/secrets\.|NPM_TOKEN|DOCKER_TOKEN|contents: write/);
  }
  const dockerfile = readFileSync("Dockerfile", "utf8");
  expect(dockerfile).not.toMatch(/TOKEN|PASSWORD|COPY \./);
});
