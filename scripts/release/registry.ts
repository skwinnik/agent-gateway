import { createHash } from "node:crypto";
import { join } from "node:path";
import { apps, npmPackages, type App, type Manifest } from "./artifacts.ts";
import type { Command } from "./credentials.ts";

type Metadata = {
  versions: Record<string, { agentGatewayCommit: string; dist: { integrity: string } }>;
  "dist-tags": Record<string, string>;
};

export class TemporaryNpmError extends Error {}

export function registries(
  dir: string,
  namespace: string,
  command: Command,
  npm = "https://registry.npmjs.org",
  docker = "docker.io",
) {
  const image = (app: App, tag: string) => `docker://${docker}/${namespace}/${app}:${tag}`;

  return {
    async metadata(app: App, timeout = 10000): Promise<Metadata> {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeout);
      const message = "Cannot verify public npm " + app;
      try {
        const res = await fetch(npm + "/" + npmPackages[app].replace("/", "%2f"), {
          headers: { "cache-control": "no-cache" },
          signal: controller.signal,
        });
        if (res.status === 404) return { versions: {}, "dist-tags": {} };
        if (res.status === 408 || res.status === 429 || res.status >= 500)
          throw new TemporaryNpmError(`${message} (${res.status})`);
        if (!res.ok) throw Error(`${message} (${res.status})`);
        return (await res.json()) as Metadata;
      } catch (error) {
        if (controller.signal.aborted) throw new TemporaryNpmError(message + " (timeout)");
        if (error instanceof TypeError) throw new TemporaryNpmError(message + " (network error)");
        throw error;
      } finally {
        clearTimeout(timer);
      }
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

// npm can accept writes before public clients can see the new version and tags.
export async function confirmLatest(m: Manifest, r: Registries) {
  const deadline = Date.now() + 300_000;
  const interval = 10_000;
  async function check(app: App) {
    try {
      const meta = await r.metadata(app, Math.min(interval, deadline - Date.now()));
      const latest = meta["dist-tags"].latest;
      const visible = npmMatches(m, app, meta);
      if (visible && latest === m.version && Date.now() < deadline) return;
      return `${app} (latest=${latest ?? "missing"}${visible ? "" : ", version missing"})`;
    } catch (error) {
      if (error instanceof TemporaryNpmError) return error.message;
      throw error;
    }
  }

  let pending;
  do {
    pending = (await Promise.all(apps.map(check))).filter(Boolean);
    if (!pending.length) return;
    const remaining = deadline - Date.now();
    if (remaining > 0)
      await new Promise((resolve) => setTimeout(resolve, Math.min(interval, remaining)));
  } while (Date.now() < deadline);
  throw Error(`Timed out confirming npm latest for ${m.version}: ${pending.join(", ")}`);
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
