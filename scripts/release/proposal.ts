import { GitHub, Manifest } from "release-please";
import { required } from "./github.ts";

export async function refresh(github: GitHub) {
  const manifest = await Manifest.fromManifest(github, "main");
  return manifest.createPullRequests();
}

export async function refreshMain() {
  const [owner, repo] = required("GITHUB_REPOSITORY").split("/");
  await refresh(await GitHub.create({ owner, repo, token: required("GH_TOKEN") }));
}

if (import.meta.main) await refreshMain();
