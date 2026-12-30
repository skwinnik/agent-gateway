import { createHash } from "node:crypto";
import { join } from "node:path";
import { apps, npmPackages, type App, type Manifest } from "./artifacts.ts";
import type { Command } from "./credentials.ts";

type Metadata = {
  versions: Record<string, { agentGatewayCommit: string; dist: { integrity: string } }>;
  "dist-tags": Record<string, string>;
};

export function registries(
  dir: string,
  namespace: string,
  command: Command,
  npm = "https://registry.npmjs.org",
  docker = "docker.io",
) {
  const image = (app: App, tag: string) => `docker://${docker}/${namespace}/${app}:${tag}`;

  return {
    async metadata(app: App): Promise<Metadata> {
      // Only reuse an existing version if its public metadata matches.
      const res = await fetch(npm + "/" + npmPackages[app].replace("/", "%2f"), {
        headers: { "cache-control": "no-cache" },
      });
      if (res.status === 404) return { versions: {}, "dist-tags": {} };
      if (!res.ok) throw Error(`Cannot verify public npm ${app} (${res.status})`);
      return (await res.json()) as Metadata;
    },
    digest(app: App, tag: string) {
      const raw = command("skopeo", ["inspect", "--raw", image(app, tag)], true);
      if (raw) return "sha256:" + createHash("sha256").update(raw).digest("hex");
    },
    labels(app: App, tag: string) {
      const raw = command("skopeo", ["inspect", "--config", image(app, tag)]);
      const labels = JSON.parse(raw!.toString()).config.Labels;
      return {
        sha: labels["org.opencontainers.image.revision"] as string,
        version: labels["org.opencontainers.image.version"] as string,
      };
    },
    tags(app: App): Record<string, string> {
      // npm dist-tag works while npm is still scanning the new version.
      const raw = command("npm", ["dist-tag", "ls", npmPackages[app], "--registry=" + npm]);
      const lines = raw!.toString().trim().split(/\r?\n/);
      return Object.fromEntries(lines.map((line) => line.split(": ")));
    },
    tag(app: App, alias: string, version: string) {
      command("npm", [
        "dist-tag",
        "add",
        npmPackages[app] + "@" + version,
        alias,
        "--registry=" + npm,
      ]);
    },
    upload(app: App, channel: Manifest["channel"]) {
      command("npm", [
        "publish",
        join(dir, app + ".tgz"),
        "--ignore-scripts",
        "--access=public",
        "--tag",
        "staging-" + channel,
        "--registry=" + npm,
      ]);
    },
    copy(app: App, tag: string) {
      command("skopeo", [
        "copy",
        "--all",
        "--preserve-digests",
        "oci:" + join(dir, app) + ":pair",
        image(app, tag),
      ]);
    },
  };
}
export type Registries = ReturnType<typeof registries>;
export const fixedTag = (m: Manifest) => (m.channel === "stable" ? m.version : "sha-" + m.sha);

function matches(actual: string | undefined, expected: string, description: string) {
  if (actual === undefined) return false;
  if (actual !== expected) throw Error("Conflicting content for " + description);
  return true;
}

function npmMatches(m: Manifest, app: App, meta: Metadata) {
  const opposite = m.channel === "canary" ? "latest" : "canary";
  if (meta["dist-tags"][opposite] === m.version)
    throw Error(`Unexpected cross-channel npm tag: ${app}@${opposite}`);
  const pkg = meta.versions[m.version];
  if (!pkg) return false;
  if (pkg.agentGatewayCommit !== m.sha)
    throw Error(`Conflicting npm source for ${app}@${m.version}`);
  if (pkg.dist?.integrity !== m[app].integrity)
    throw Error(`Conflicting content for npm ${app}@${m.version}`);
  return true;
}

export async function upload(m: Manifest, r: Registries) {
  const fixed = fixedTag(m);
  const imageMatches = (app: App) =>
    matches(r.digest(app, fixed), m[app].digest, `Docker ${app}:${fixed}`);
  // Preflight all four fixed identifiers before attempting a new write.
  const missing: App[] = [];
  for (const app of apps) {
    if (!npmMatches(m, app, await r.metadata(app))) missing.push(app);
    imageMatches(app);
  }
  for (const app of missing) {
    r.upload(app, m.channel);
    console.log(`Uploaded npm ${app}@${m.version}`);
  }
  for (const app of apps) {
    if (!imageMatches(app)) {
      r.copy(app, fixed);
      console.log(`Uploaded Docker ${app}:${fixed}`);
    }
    if (!imageMatches(app)) throw Error(`Missing Docker ${app}:${fixed}`);
  }
}
