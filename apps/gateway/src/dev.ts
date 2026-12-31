import { X509Certificate, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync, renameSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import {
  developmentInfo,
  privateDatabases,
  worktree,
  type DevelopmentInfo,
} from "@agent-gateway/development";
import { command, type DevelopmentAdmin } from "./admin";
import { join, resolve } from "node:path";
import { generate } from "selfsigned";
import { createServer, type ViteDevServer } from "vite-plus";
import { serve } from "./serve";

const host = "127.0.0.1";
const checkout = resolve(import.meta.dirname, "../../..");
const ports = developmentInfo.pick({ port: true, managementPort: true });
function preferences(file: string) {
  try {
    return ports.parse(JSON.parse(readFileSync(file, "utf8")));
  } catch {
    return { port: 8444, managementPort: 8080 };
  }
}

async function localCertificate() {
  const pair = await generate([{ name: "commonName", value: host }], {
    keyType: "ec",
    algorithm: "sha256",
    extensions: [
      { name: "basicConstraints", cA: false },
      { name: "keyUsage", digitalSignature: true },
      { name: "extKeyUsage", serverAuth: true },
      { name: "subjectAltName", altNames: [{ type: 7, ip: host }] },
    ],
  });
  return { cert: Buffer.from(pair.cert), key: Buffer.from(pair.private) };
}

export async function startDevelopment({
  root = checkout,
  port,
  managementPort,
}: { root?: string; port?: number; managementPort?: number } = {}) {
  const tree = worktree(root);
  privateDatabases(tree.gateway, ["owner.lock", "gateway.db"]);
  const file = join(tree.gateway, "ports.json");
  const preferred = preferences(file);
  const tls = await localCertificate();
  let ready: Omit<DevelopmentInfo, "defaultId"> | undefined;
  const development: DevelopmentAdmin = {
    root: tree.root,
    socketPath: tree.admin,
    handle(action, daemons) {
      if (!ready) throw Error("Gateway is starting.");
      if (action === "development.info")
        return JSON.stringify({ ...ready, defaultId: daemons.defaultDaemon() });
      if (action === "development.provision") return JSON.stringify(daemons.provisionDefault());
    },
  };
  const config = {
    host,
    managementHost: host,
    port: port ?? preferred.port,
    managementPort: managementPort ?? preferred.managementPort,
    url: "",
    localDaemon: undefined,
    development,
    tls,
  };
  let vite: ViteDevServer | undefined;
  const gateway = await serve(tree.gateway, config, (req, res) => {
    if (!vite) return res.writeHead(503).end("Starting the dashboard.");
    vite.middlewares(req, res);
  });
  async function close() {
    ready = undefined;
    gateway.close();
    await vite?.close();
  }
  try {
    vite = await createServer({
      root: resolve(import.meta.dirname, ".."),
      server: { middlewareMode: true, ws: { server: gateway.http }, cors: false },
    });
    const bound = {
      port: (gateway.wss.address() as AddressInfo).port,
      managementPort: (gateway.http.address() as AddressInfo).port,
    };
    const temp = join(tree.gateway, randomUUID());
    try {
      writeFileSync(temp, JSON.stringify(bound), { mode: 0o600, flag: "wx" });
      renameSync(temp, file);
    } finally {
      rmSync(temp, { force: true });
    }
    ready = {
      root: tree.root,
      ...bound,
      fingerprint: new X509Certificate(tls.cert).fingerprint256,
    };
    const dashboard = `http://${host}:${bound.managementPort}`;
    return {
      http: gateway.http,
      url: gateway.url,
      dashboard,
      close,
      message: `Worktree  ${tree.root}\nDashboard  ${dashboard}/\nDaemon endpoint  ${gateway.url}\n\nStart the daemon in another terminal in this worktree:\n  pnpm dev:daemon`,
    };
  } catch (error) {
    await close();
    throw error;
  }
}

if (import.meta.main) {
  try {
    const args = process.argv.slice(2);
    if (args.length) {
      const tree = worktree(checkout);
      if (!["create", "reconnect", "status", "revoke"].includes(args[0])) throw Error();
      console.log(await command(tree.gateway, args, tree.admin));
    } else {
      const app = await startDevelopment();
      function stop() {
        process.off("SIGTERM", stop);
        process.off("SIGINT", stop);
        void app.close();
      }
      process.once("SIGTERM", stop);
      process.once("SIGINT", stop);
      console.log(app.message);
    }
  } catch (error) {
    const busy = error instanceof Error && "errcode" in error && error.errcode === 5;
    console.error(
      busy
        ? "Gateway already running in this worktree."
        : process.argv.length > 2
          ? "Check this worktree's running gateway, daemon ID and foreground mode."
          : error,
    );
    process.exitCode = 1;
  }
}
