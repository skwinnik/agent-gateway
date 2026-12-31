import { userInfo } from "node:os";
import { join, resolve } from "node:path";
import { generate } from "selfsigned";
import { createServer, type ViteDevServer } from "vite-plus";
import { developmentDaemon, serve } from "./serve";

const host = "127.0.0.1";
const dashboardPort = 8080;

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
  storage = join(userInfo().homedir, ".agent-gateway-server"),
  source = import.meta.dirname,
  port = 8444,
  managementPort = dashboardPort,
} = {}) {
  const config = {
    host,
    port,
    managementHost: host,
    managementPort,
    url: `wss://${host}:${port}/ws`,
    localDaemon: developmentDaemon(source),
    tls: await localCertificate(),
  };
  let vite: ViteDevServer | undefined;
  const gateway = await serve(storage, config, (req, res) => {
    if (!vite) return res.writeHead(503).end("Starting the dashboard.");
    vite.middlewares(req, res);
  });
  try {
    vite = await createServer({
      root: resolve(import.meta.dirname, ".."),
      server: { middlewareMode: true, ws: { server: gateway.http }, cors: false },
    });
  } catch (error) {
    gateway.close();
    throw error;
  }
  return {
    http: gateway.http,
    url: config.url,
    async close() {
      gateway.close();
      await vite.close();
    },
  };
}

if (import.meta.main) {
  try {
    const app = await startDevelopment();
    function stop() {
      process.off("SIGTERM", stop);
      process.off("SIGINT", stop);
      void app.close();
    }
    process.once("SIGTERM", stop);
    process.once("SIGINT", stop);
    console.log(`Dashboard  http://${host}:${dashboardPort}/\nDaemon endpoint  ${app.url}`);
  } catch (error) {
    const busy = error instanceof Error && "errcode" in error && error.errcode === 5;
    console.error(busy ? "Gateway already running. Stop it before running pnpm dev." : error);
    process.exitCode = 1;
  }
}
