import { resolve } from "node:path";
import { appendFileSync } from "node:fs";
import { required } from "./github.ts";
import { promote } from "./promote.ts";
import { artifacts, selected, type Manifest } from "./artifacts.ts";
import { authenticated } from "./credentials.ts";
import { registries, upload, type Registries } from "./registry.ts";

export async function publish(manifest: Manifest, registry: Registries) {
  await upload(manifest, registry);
  const promoted = await promote(manifest, registry);
  appendFileSync(required("GITHUB_OUTPUT"), `promoted=${promoted}\n`);
}

if (import.meta.main) {
  const dir = resolve(process.argv[2]);
  const manifest = artifacts(dir, selected());
  await authenticated(async (namespace, command) => {
    console.log(`Verified ${manifest.version} for Docker Hub namespace ${namespace}`);
    await publish(manifest, registries(dir, namespace, command));
  });
}
