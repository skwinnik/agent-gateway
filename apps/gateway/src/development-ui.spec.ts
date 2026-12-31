import { once } from "node:events";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer as http } from "node:http";
import type { AddressInfo } from "node:net";
import { join, dirname } from "node:path";
import { createServer } from "vite-plus";
import { expect, onTestFinished, test, vi } from "vite-plus/test";
import { worktree } from "@agent-gateway/development";
import { catalogUI, developmentUI } from "./development-ui";

function fixture() {
  const root = mkdtempSync("/tmp/dev-ui-");
  const tree = worktree(root);
  onTestFinished(() => {
    for (const path of [root, dirname(tree.admin)]) rmSync(path, { recursive: true, force: true });
  });
  return tree;
}

async function start(root: string, embedded = false, plugin = developmentUI(root)) {
  const vite = await createServer({
    root,
    configFile: false,
    plugins: [plugin],
    logLevel: "silent",
    optimizeDeps: { noDiscovery: true },
    server: { host: "127.0.0.1", port: 0, middlewareMode: embedded, hmr: false },
  });
  if (!embedded) await vite.listen();
  const server = embedded ? http(vite.middlewares).listen(0, "127.0.0.1") : vite.httpServer!;
  if (embedded) await once(server, "listening");
  onTestFinished(async () => {
    if (embedded) server.close();
    await vite.close();
  });
  return "http://127.0.0.1:" + (server.address() as AddressInfo).port;
}

test.each([true, false])(
  "Vite keeps private state out of static files and transforms (embedded %s)",
  async (embedded) => {
    const tree = fixture();
    writeFileSync(join(tree.root, "index.html"), "<title>Dashboard</title>");
    const file = join(tree.gateway, "config.json");
    writeFileSync(file, JSON.stringify({ name: "private-sentinel" }));
    const base = await start(tree.root, embedded);
    expect(await (await fetch(base + "/")).text()).toContain("Dashboard");
    for (const path of [
      "/.dev/gateway/config.json",
      "/@fs/" + file,
      "/.dev/gateway/config.json?raw",
      "/@fs/" + file + "?import",
    ]) {
      const res = await fetch(base + path);
      expect(await res.text()).not.toContain("private-sentinel");
    }
  },
);

test("standalone UI follows live gateway ports, stops without a target and honors an explicit URL", async () => {
  const tree = fixture();
  async function backend(name: string) {
    const server = http((_req, res) => res.end(name)).listen(0, "127.0.0.1");
    await once(server, "listening");
    onTestFinished(() => {
      server.close();
    });
    return (server.address() as AddressInfo).port;
  }
  const a = await backend("a");
  const b = await backend("b");
  let managementPort = a;
  const base = await start(tree.root);
  const endpoint = base + "/api/v1/daemons";
  expect((await fetch(endpoint)).status).toBe(503);
  const admin = http((_req, res) =>
    res.end(
      JSON.stringify({
        root: tree.root,
        managementPort,
        port: 8444,
        fingerprint: "example",
        defaultId: null,
      }),
    ),
  ).listen(tree.admin);
  await once(admin, "listening");
  onTestFinished(() => {
    admin.close();
  });
  chmodSync(tree.admin, 0o600);
  expect(await (await fetch(endpoint)).text()).toBe("a");
  managementPort = b;
  expect(await (await fetch(endpoint)).text()).toBe("b");
  const explicit = await start(tree.root, false, developmentUI(tree.root, "http://127.0.0.1:" + a));
  expect(await (await fetch(explicit + "/api/v1/daemons")).text()).toBe("a");
});

test("the Storybook server rejects management traffic and keeps worktree files private", async () => {
  const tree = fixture();
  const received = vi.fn();
  const target = http((_req, res) => {
    received();
    res.end();
  }).listen(0, "127.0.0.1");
  await once(target, "listening");
  onTestFinished(() => {
    target.close();
    vi.unstubAllEnvs();
  });
  vi.stubEnv(
    "GATEWAY_MANAGEMENT_URL",
    "http://127.0.0.1:" + (target.address() as AddressInfo).port,
  );
  const file = join(tree.gateway, "config.json");
  writeFileSync(file, "private-sentinel");
  const base = await start(tree.root, true, catalogUI());
  expect((await fetch(base + "/api/v1/events")).status).toBe(404);
  expect((await fetch(base + "/api/unhandled", { method: "POST" })).status).toBe(404);
  expect(received).not.toHaveBeenCalled();
  for (const path of ["/.dev/gateway/config.json", "/@fs/" + file + "?raw"]) {
    expect(await (await fetch(base + path)).text()).not.toContain("private-sentinel");
  }
});
