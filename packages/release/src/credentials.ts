import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { required } from "./github.ts";

export function settings() {
  assert(
    process.env.GITHUB_EVENT_NAME === "push" && process.env.GITHUB_REF === "refs/heads/main",
    "Expected main push",
  );
  const namespace = required("DOCKER_NAMESPACE");
  assert(/^[a-z0-9][a-z0-9_-]*$/.test(namespace), "Invalid Docker Hub namespace");
  return {
    namespace,
    username: required("DOCKER_USERNAME"),
    docker: required("DOCKER_TOKEN"),
    npm: required("NPM_TOKEN"),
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
    const npmrc = join(cwd, ".npmrc");
    const auth = join(cwd, "auth.json");
    writeFileSync(npmrc, "//registry.npmjs.org/:_authToken=" + npm + "\n", { mode: 0o600 });
    const command: Command = (tool, args, allowMissing) => {
      const result = spawnSync(tool, args, {
        cwd,
        env: {
          PATH: process.env.PATH,
          HOME: cwd,
          npm_config_userconfig: npmrc,
          REGISTRY_AUTH_FILE: auth,
        },
        input: args[0] === "login" ? docker + "\n" : undefined,
        timeout: 600000,
      });
      if (result.status === 0) return result.stdout;
      if (allowMissing && /manifest unknown|name unknown/i.test(result.stderr?.toString() ?? ""))
        return;
      throw Error(`${tool} ${args[0]} failed (exit ${result.status})`);
    };
    command("npm", ["whoami", "--registry=https://registry.npmjs.org"]);
    command("skopeo", ["login", "--username", username, "--password-stdin", "docker.io"]);
    await publish(namespace, command);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
