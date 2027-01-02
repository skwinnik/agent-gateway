import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [dir, arch, sha] = process.argv.slice(2);
assert(["amd64", "arm64"].includes(arch) && /^[a-f0-9]{40}$/.test(sha));
const engine = process.env.CONTAINER_ENGINE ?? "docker";
const platform = "linux/" + arch;
const context = mkdtempSync(join(tmpdir(), "image-"));
try {
  copyFileSync("Dockerfile", join(context, "Dockerfile"));
  for (const app of ["daemon", "gateway"]) {
    const tag = `localhost/${app}:${sha}-${arch}`;
    const archive = join(context, "app.tgz");
    copyFileSync(join(dir, app + ".tgz"), archive);
    const original = (file: string) =>
      execFileSync("tar", ["-xOf", archive, "package/" + file], { maxBuffer: 16 * 1024 * 1024 });
    const { version } = JSON.parse(original("package.json").toString());
    execFileSync(
      engine,
      [
        "build",
        "--platform",
        platform,
        "--build-arg",
        "APP=" + app,
        "--label",
        "org.opencontainers.image.revision=" + sha,
        "--label",
        "org.opencontainers.image.version=" + version,
        "-t",
        tag,
        context,
      ],
      { stdio: "inherit" },
    );
    const [image] = JSON.parse(execFileSync(engine, ["image", "inspect", tag]).toString());
    assert.equal(image.Os + "/" + image.Architecture, platform);
    assert.equal(image.Config.User, "node");
    assert.deepEqual(image.Config.Entrypoint, ["node", "/opt/package/dist/index.mjs"]);
    const run = (...args: string[]) =>
      execFileSync(engine, ["run", "--rm", "--platform", platform, ...args], {
        maxBuffer: 16 * 1024 * 1024,
      });
    const files = ["package.json", "dist/index.mjs"];
    if (app === "gateway") files.push("dist/validate-mcp.mjs");
    if (app === "daemon")
      files.push(
        ...["index.mjs", "LICENSE", "LICENSE.pi", "NOTICE", "THIRD-PARTY", "package.json"].map(
          (file) => "dist/runtimes/pi/" + file,
        ),
      );
    let bytes = 0;
    for (const file of files) {
      const source = original(file);
      assert(run("--entrypoint", "cat", tag, "/opt/package/" + file).equals(source), file);
      bytes += source.length;
    }
    if (app === "daemon") console.log("Installed daemon on " + platform + ": " + bytes + " bytes");
    assert.equal(run(tag, "--version").toString().trim(), version);
    assert.match(run(tag, "--help").toString(), app === "gateway" ? /gateway serve/ : /run\|setup/);
    console.log(`Verified ${tag} at ${version}`);
  }
} finally {
  rmSync(context, { recursive: true, force: true });
}
