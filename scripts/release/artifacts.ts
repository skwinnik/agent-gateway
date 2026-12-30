import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { required } from "./github.ts";
import type { Selection } from "./select.ts";

export const apps = ["daemon", "gateway"] as const;
export type App = (typeof apps)[number];
export const npmPackages = {
  daemon: "@skwinnik/agent-gateway-daemon",
  gateway: "@skwinnik/agent-gateway",
} as const satisfies Record<App, string>;
export type Identity = Pick<Selection, "channel" | "version" | "sha">;
export type Manifest = Identity & Record<App, { integrity: string; digest: string }>;
const architectures = ["amd64", "arm64"];
const indexType = "application/vnd.oci.image.index.v1+json";
type Descriptor = {
  mediaType: string;
  digest: string;
  size: number;
  platform?: { architecture: string; os: string };
};

function digest(bytes: Buffer) {
  return "sha256:" + createHash("sha256").update(bytes).digest("hex");
}

function blob(dir: string, ref: Descriptor) {
  assert(/^sha256:[a-f0-9]{64}$/.test(ref.digest));
  const path = join(dir, "blobs", "sha256", ref.digest.slice(7));
  const data = readFileSync(path);
  assert(data.length === ref.size && digest(data) === ref.digest, "Invalid OCI blob " + ref.digest);
  return data;
}

function readIndex(dir: string): Descriptor[] {
  return JSON.parse(readFileSync(join(dir, "index.json"), "utf8")).manifests;
}

function platform(dir: string, ref: Descriptor, identity: Identity, arch: string, target?: string) {
  const copy = (desc: Descriptor) => {
    const data = blob(dir, desc);
    if (target) writeFileSync(join(target, "blobs", "sha256", desc.digest.slice(7)), data);
    return data;
  };
  const manifest = JSON.parse(copy(ref).toString());
  const config = JSON.parse(copy(manifest.config).toString());
  assert(config.os === "linux" && config.architecture === arch, "Unexpected image platform");
  assert.equal(config.config.Labels["org.opencontainers.image.revision"], identity.sha);
  assert.equal(config.config.Labels["org.opencontainers.image.version"], identity.version);
  for (const layer of manifest.layers) copy(layer);
}

function assemble(source: string, target: string, identity: Identity, app: App) {
  copyFileSync(join(source, "packages", app + ".tgz"), join(target, app + ".tgz"));
  const dir = join(target, app);
  mkdirSync(join(dir, "blobs", "sha256"), { recursive: true });
  const manifests = architectures.map((arch) => {
    const from = join(source, arch, app);
    const refs = readIndex(from);
    assert.equal(refs.length, 1);
    const [ref] = refs;
    platform(from, ref, identity, arch, dir);
    return {
      mediaType: ref.mediaType,
      digest: ref.digest,
      size: ref.size,
      platform: { os: "linux", architecture: arch },
    };
  });
  const index = Buffer.from(JSON.stringify({ schemaVersion: 2, mediaType: indexType, manifests }));
  const hash = digest(index);
  writeFileSync(join(dir, "blobs", "sha256", hash.slice(7)), index);
  writeFileSync(join(dir, "oci-layout"), JSON.stringify({ imageLayoutVersion: "1.0.0" }));
  writeFileSync(
    join(dir, "index.json"),
    JSON.stringify({
      schemaVersion: 2,
      mediaType: indexType,
      manifests: [
        {
          mediaType: indexType,
          size: index.length,
          digest: hash,
          annotations: { "org.opencontainers.image.ref.name": "pair" },
        },
      ],
    }),
  );
}

function inspect(dir: string, identity: Identity, app: App) {
  const file = join(dir, app + ".tgz");
  const pkg = JSON.parse(execFileSync("tar", ["-xOf", file, "package/package.json"]).toString());
  assert.equal(pkg.name, npmPackages[app]);
  assert.equal(pkg.version, identity.version);
  assert.equal(pkg.agentGatewayCommit, identity.sha);
  const integrity = "sha512-" + createHash("sha512").update(readFileSync(file)).digest("base64");
  const layout = join(dir, app);
  const refs = readIndex(layout);
  assert.equal(refs.length, 1);
  const [index] = refs;
  const { manifests } = JSON.parse(blob(layout, index).toString());
  assert.equal(manifests.length, 2);
  architectures.forEach((arch, i) => {
    assert.deepEqual(manifests[i].platform, { os: "linux", architecture: arch });
    platform(layout, manifests[i], identity, arch);
  });
  return { integrity, digest: index.digest };
}

export function artifacts(dir: string, identity: Identity, source?: string): Manifest {
  if (source) {
    mkdirSync(dir, { recursive: true });
    for (const app of apps) assemble(source, dir, identity, app);
  }
  const manifest = {
    ...identity,
    daemon: inspect(dir, identity, "daemon"),
    gateway: inspect(dir, identity, "gateway"),
  };
  const file = join(dir, "manifest.json");
  if (source) writeFileSync(file, JSON.stringify(manifest, null, 2) + "\n");
  else
    assert.deepEqual(
      JSON.parse(readFileSync(file, "utf8")),
      manifest,
      "Saved artifacts differ from selected release",
    );
  return manifest;
}

export function selected(): Identity {
  const channel = required("CHANNEL");
  assert(channel === "stable" || channel === "canary");
  return { sha: required("GITHUB_SHA"), channel, version: required("VERSION") };
}

if (import.meta.main) artifacts(process.argv[2], selected(), process.argv[3]);
