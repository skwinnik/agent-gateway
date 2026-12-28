import { existsSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { createServer } from "node:http";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

const apps = ["gateway", "agent-host", "telegram", "gateway-admin"];
const sharedPackages = ["gateway-probes", "process-storage", "admin-ui"];
const requiredShared = {
  gateway: ["gateway-probes", "process-storage", "admin-ui"],
  "agent-host": ["gateway-probes", "process-storage"],
  telegram: ["gateway-probes", "process-storage"],
  "gateway-admin": ["admin-ui"],
};
const outputs = [
  ...apps.map((app) => `apps/${app}/dist`),
  ...sharedPackages.map((name) => `packages/${name}/dist`),
];
assert.equal(outputs.length, 7);
for (const path of outputs)
  assert.equal(existsSync(path), false, "Verification requires absent outputs");
const revision = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
function command(args) {
  const result = spawnSync("pnpm", args, { encoding: "utf8", timeout: 60000 });
  assert.equal(result.status, 0, `pnpm ${args.join(" ")} failed: ${result.stderr}`);
  return result.stdout;
}
function noSiblings(app) {
  for (const other of apps.filter((name) => name !== app))
    assert.equal(existsSync(`apps/${other}/dist`), false);
}
function signalGroup(child, signal) {
  try {
    process.kill(-child.pid, signal);
  } catch (error) {
    if (error.code !== "ESRCH") throw error;
  }
}
async function serve(app, action, port, verify) {
  const child = spawn("pnpm", ["--filter", `@agent-gateway/${app}`, "run", action], {
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stderr = "";
  child.stdout.resume();
  child.stderr.on("data", (data) => {
    stderr += data;
  });
  const done = new Promise((resolve) =>
    child.once("close", (code, signal) => resolve({ code, signal })),
  );
  try {
    let response;
    for (let attempt = 0; attempt < 150; attempt++) {
      assert.equal(child.exitCode, null, "Documented start exited early");
      try {
        response = await fetch(`http://127.0.0.1:${port}/${app === "gateway" ? "healthz" : ""}`, {
          signal: AbortSignal.timeout(100),
        });
        break;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 40));
      }
    }
    assert.ok(response, "Documented start did not become ready");
    await verify(response);
    assert.equal(stderr.includes("SQLite"), false);
    noSiblings(app);
  } finally {
    signalGroup(child, "SIGTERM");
    const timer = setTimeout(() => {
      try {
        signalGroup(child, "SIGKILL");
      } catch {}
    }, 3000);
    await done;
    clearTimeout(timer);
  }
  await assert.rejects(fetch(`http://127.0.0.1:${port}/`));
}
for (const app of apps) {
  try {
    const manifestPath = `apps/${app}/package.json`;
    assert.ok(existsSync(manifestPath), "Independent application manifest must exist");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    assert.deepEqual(manifest.devDependencies, {
      ...Object.fromEntries(
        requiredShared[app].map((name) => [`@agent-gateway/${name}`, "workspace:*"]),
      ),
      ...(app === "gateway" ? { jose: "6.3.1", "structured-headers": "2.1.1" } : {}),
      ...(["gateway", "agent-host"].includes(app) ? { "http-message-sig": "0.4.0" } : {}),
      ...(["gateway", "agent-host"].includes(app)
        ? { asn1js: "4.1.0", pkijs: "4.0.1", ws: "8.23.4" }
        : {}),
      ...(app === "gateway-admin" ? { react: "19.3.1", "react-dom": "19.3.1" } : {}),
    });
    for (const field of ["dependencies", "optionalDependencies", "peerDependencies"])
      assert.equal(manifest[field], undefined);
    command(["--filter", `@agent-gateway/${app}...`, "run", "build"]);
    assert.ok(existsSync(`apps/${app}/dist`));
    noSiblings(app);
    for (const shared of sharedPackages) {
      assert.equal(
        existsSync(`packages/${shared}/dist`),
        requiredShared[app].includes(shared),
        `${app} must build exactly its required shared packages: ${shared}`,
      );
    }
    if (app === "gateway") {
      assert.deepEqual(readdirSync("apps/gateway/dist"), ["index.mjs"]);
      await serve(app, "start", 8080, async (health) => {
        assert.equal(await health.text(), "ok");
        assert.equal(await (await fetch("http://127.0.0.1:8080/revision")).text(), revision);
        assert.equal((await fetch("http://127.0.0.1:8080/unknown")).status, 404);
      });
    } else if (app === "gateway-admin") {
      const builtHtml = "apps/gateway-admin/dist/index.html";
      assert.ok(existsSync(builtHtml), "Standalone build emits its static entry");
      const builtDocument = new JSDOM(readFileSync(builtHtml, "utf8")).window.document;
      assert.equal(builtDocument.querySelectorAll("script").length, 1);
      assert.equal(builtDocument.scripts[0].type, "module");
      assert.match(builtDocument.scripts[0].getAttribute("src"), /^\/assets\/[^/]+\.js$/);
      assert.equal(builtDocument.scripts[0].textContent, "");
      assert.ok(
        readdirSync("apps/gateway-admin/dist", { recursive: true }).some((file) =>
          /\.js$/i.test(file),
        ),
        "Standalone build emits a React entry",
      );
      for (const [action, port] of [
        ["start", 4173],
        ["dev", 5173],
      ]) {
        await serve(app, action, port, async (response) => {
          assert.equal(response.status, 200);
          const html = await response.text();
          const document = new JSDOM(html).window.document;
          assert.equal(document.querySelectorAll("#root").length, 1);
          const scripts = [...document.scripts];
          assert.deepEqual(
            scripts.map((script) => script.getAttribute("src")),
            action === "dev"
              ? ["/@vite/client", "/src/main.tsx"]
              : [builtDocument.scripts[0].getAttribute("src")],
          );
          for (const script of scripts) {
            assert.equal(script.type, "module");
            assert.equal(script.textContent, "");
          }
        });
      }
    } else {
      assert.deepEqual(readdirSync(`apps/${app}/dist`), ["index.mjs"]);
      for (const args of [[], ["--help"]]) {
        const output = command(["--filter", `@agent-gateway/${app}`, "run", "start", ...args]);
        assert.ok(output.includes(app) && output.includes("check --gateway <origin>"));
      }
      const requests = [];
      const local = createServer((req, res) => {
        requests.push(req.method + " " + req.url);
        res.end(req.url === "/healthz" ? "ok" : revision);
      });
      await new Promise((resolve) => local.listen(0, "127.0.0.1", resolve));
      try {
        const child = spawn("pnpm", [
          "--filter",
          `@agent-gateway/${app}`,
          "run",
          "start",
          "check",
          "--gateway",
          `http://127.0.0.1:${local.address().port}`,
        ]);
        let output = "";
        child.stdout.on("data", (data) => {
          output += data;
        });
        child.stderr.resume();
        assert.equal(await new Promise((resolve) => child.once("close", resolve)), 0);
        assert.ok(output.includes(revision));
        assert.deepEqual(requests, ["GET /healthz", "GET /revision"]);
      } finally {
        await new Promise((resolve) => local.close(resolve));
      }
      const failure = spawnSync(
        "pnpm",
        [
          "--filter",
          `@agent-gateway/${app}`,
          "run",
          "start",
          "check",
          "--gateway",
          "http://127.0.0.1:1",
        ],
        { encoding: "utf8", timeout: 8000 },
      );
      assert.notEqual(failure.status, 0);
      assert.match(failure.stderr, /gateway check failed \(transport\)/);
    }
    noSiblings(app);
    console.log(
      `${app}: independent clean build, required shared outputs, documented starts, no sibling output, stopped`,
    );
  } finally {
    // All these output paths were absent at entry and produced only by this run.
    for (const path of outputs) rmSync(path, { recursive: true, force: true });
  }
}
