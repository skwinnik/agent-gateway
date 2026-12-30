import { resolve } from "node:path";
import { appendFileSync } from "node:fs";
import { required } from "./github.ts";
import { promote } from "./promote.ts";
import { artifacts, selected } from "./artifacts.ts";
import { authenticated } from "./credentials.ts";
import { registries, upload } from "./registry.ts";

const dir = resolve(process.argv[2]);
const manifest = artifacts(dir, selected());
await authenticated(async (namespace, command) => {
  console.log(`Verified ${manifest.version} for Docker Hub namespace ${namespace}`);
  const registry = registries(dir, namespace, command);
  await upload(manifest, registry);
  const promoted = await promote(manifest, registry);
  appendFileSync(required("GITHUB_OUTPUT"), `promoted=${promoted}\n`);
});
