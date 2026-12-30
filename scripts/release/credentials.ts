import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { required } from "./github.ts";

// npm exchanges the Actions identity and signs provenance for each package.
const npmEnvironment = [
  "ACTIONS_ID_TOKEN_REQUEST_URL",
  "ACTIONS_ID_TOKEN_REQUEST_TOKEN",
  "GITHUB_ACTIONS",
  "GITHUB_EVENT_NAME",
  "GITHUB_REF",
  "GITHUB_REPOSITORY",
  "GITHUB_REPOSITORY_ID",
  "GITHUB_REPOSITORY_OWNER_ID",
  "GITHUB_RUN_ATTEMPT",
  "GITHUB_RUN_ID",
  "GITHUB_SERVER_URL",
  "GITHUB_SHA",
  "GITHUB_WORKFLOW_REF",
  "RUNNER_ENVIRONMENT",
];

export function settings() {
  assert(
    process.env.GITHUB_ACTIONS === "true" &&
      process.env.GITHUB_EVENT_NAME === "push" &&
      process.env.GITHUB_REF === "refs/heads/main",
    "Expected main push",
  );
  const namespace = required("DOCKER_NAMESPACE");
  assert(/^[a-z0-9][a-z0-9_-]*$/.test(namespace), "Invalid Docker Hub namespace");
  return {
    namespace,
    username: required("DOCKER_USERNAME"),
    docker: required("DOCKER_TOKEN"),
    npm: Object.fromEntries(npmEnvironment.map((name) => [name, required(name)])),
  };
}

export type Command = (
  tool: "npm" | "skopeo",
  args: string[],
  allowMissing?: boolean,
) => Buffer | undefined;

export async function authenticated(
  publish: (namespace: string, command: Command) => Promise<void>,
) {
  const { namespace, username, docker, npm } = settings();
  const cwd = mkdtempSync(join(tmpdir(), "registries-"));
  try {
    const auth = join(cwd, "auth.json");
    const command: Command = (tool, args, allowMissing) => {
      const result = spawnSync(tool, args, {
        cwd,
        env: {
          PATH: process.env.PATH,
          HOME: cwd,
          ...(tool === "npm" ? npm : { REGISTRY_AUTH_FILE: auth }),
        },
        input: tool === "skopeo" && args[0] === "login" ? docker + "\n" : undefined,
        timeout: 600000,
      });
      if (result.status === 0) return result.stdout;
      if (allowMissing && /manifest unknown|name unknown/i.test(result.stderr?.toString() ?? ""))
        return;
      throw Error(`${tool} ${args[0]} failed (exit ${result.status})`);
    };
    command("skopeo", ["login", "--username", username, "--password-stdin", "docker.io"]);
    await publish(namespace, command);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
