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
    tag(app: App, alias: string, version?: string) {
      const name = npmPackages[app];
      const args = version ? ["add", name + "@" + version] : ["rm", name];
      command("npm", ["dist-tag", ...args, alias, "--registry=" + npm]);
    },
    upload(app: App, tag: string) {
      command("npm", [
        "publish",
        join(dir, app + ".tgz"),
        "--ignore-scripts",
        "--access=public",
        "--tag",
        tag,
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
export const stagingTag = (m: Manifest) => "staging-" + m.sha;

// Remove after npm latest points at the first stable release.
export const initialCanary = (version: string) => /^0\.1\.1-canary\.[1-9]\d*$/.test(version);

function matches(actual: string | undefined, expected: string, description: string) {
  if (actual === undefined) return false;
  if (actual !== expected) throw Error("Conflicting content for " + description);
  return true;
}

export async function upload(m: Manifest, r: Registries) {
  const fixed = fixedTag(m);
  const npmMatches = async (app: App) => {
    const meta = await r.metadata(app);
    const opposite = m.channel === "canary" ? "latest" : "canary";
    if (meta["dist-tags"][opposite] === m.version && !initialCanary(m.version))
      throw Error(`Unexpected cross-channel npm tag: ${app}@${opposite}`);
    const pkg = meta.versions[m.version];
    if (pkg && pkg.agentGatewayCommit !== m.sha)
      throw Error(`Conflicting npm source for ${app}@${m.version}`);
    return matches(pkg?.dist.integrity, m[app].integrity, `npm ${app}@${m.version}`);
  };
  const imageMatches = (app: App) =>
    matches(r.digest(app, fixed), m[app].digest, `Docker ${app}:${fixed}`);
  // Preflight all four fixed identifiers before attempting a new write.
  const missing: App[] = [];
  for (const app of apps) {
    if (!(await npmMatches(app))) missing.push(app);
    imageMatches(app);
  }
  for (const app of missing) {
    r.upload(app, stagingTag(m));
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
