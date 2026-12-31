import { readFileSync, statSync } from "node:fs";
import { createServer } from "node:https";
import type { RequestListener, Server } from "node:http";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { administer, type DevelopmentAdmin } from "./admin";
import { Telegram } from "./telegram/polling";
import { Coordinator } from "./coordinator";
import { attach } from "./endpoint";
import { management, loopback } from "./management";
import { shareCertificate } from "./certificate";

export class ListenerError extends Error {}

export function developmentDaemon(directory: string) {
  const root = resolve(directory, "../../..");
  if (resolve(directory, "..") !== resolve(root, "apps/gateway"))
    throw new ListenerError("--dev requires the gateway from a repository checkout.");
  const entry = resolve(root, "apps/daemon/dist/index.mjs");
  if (/[\r\n]/.test(entry)) throw new ListenerError("--dev requires a single-line checkout path.");
  if (!statSync(entry, { throwIfNoEntry: false })?.isFile())
    throw new ListenerError("Local daemon build missing. Run pnpm build from the repository root.");
  return entry;
}

export function options(args: string[], directory = import.meta.dirname) {
  const { values } = parseArgs({
    args,
    options: {
      url: { type: "string" },
      cert: { type: "string" },
      key: { type: "string" },
      dev: { type: "boolean" },
      port: { type: "string", default: "8443" },
      host: { type: "string", default: "127.0.0.1" },
      "management-host": { type: "string", default: "127.0.0.1" },
      "management-port": { type: "string", default: "8080" },
    },
  });
  function port(value: string, flag: string) {
    const n = Number(value);
    if (!Number.isInteger(n) || n < 1 || n > 65535) throw new ListenerError("Invalid " + flag);
    return n;
  }
  if (!values.host || !values["management-host"]) throw new ListenerError("Invalid listener host");
  return {
    url: values.url ?? "",
    localDaemon: values.dev ? developmentDaemon(directory) : undefined,
    tls: { cert: readFileSync(values.cert ?? ""), key: readFileSync(values.key ?? "") },
    host: values.host,
    port: port(values.port, "--port"),
    managementHost: values["management-host"],
    managementPort: port(values["management-port"], "--management-port"),
  };
}

async function listen(
  server: Server,
  host: string,
  port: number,
  label: string,
  flexible = false,
): Promise<void> {
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject).listen(port, host, () => {
        server.off("error", reject);
        resolve();
      });
    });
  } catch (error) {
    if (flexible && port && (error as NodeJS.ErrnoException).code === "EADDRINUSE")
      return listen(server, host, 0, label);
    throw new ListenerError(`Cannot start ${label} ${port}. Check the address and port.`);
  }
}

export async function serve(
  dir: string,
  config: ReturnType<typeof options> & { development?: DevelopmentAdmin },
  dashboard?: RequestListener,
) {
  const wss = createServer(config.tls, (_, res) => res.writeHead(404).end());
  const dev = config.development;
  let url = config.url;
  async function resolveUrl() {
    await listen(wss, config.host, config.port, "WSS listener on --port", !!dev);
    const bound = wss.address();
    if (dev && bound && typeof bound !== "string") url = `wss://127.0.0.1:${bound.port}/ws`;
    return url;
  }
  const admin = await administer(
    dir,
    resolveUrl,
    (id) => connections.registration(id),
    config.localDaemon,
    dev,
  ).catch((error) => {
    wss.close();
    wss.closeAllConnections();
    throw error;
  });
  const sessions: Coordinator = new Coordinator(
    admin.store,
    (id) => !!connections.registration(id),
  );
  const connections = attach(wss, new URL(url).pathname, admin.store, {
    sessions,
    changed: () => admin.daemons.onChange?.(),
  });
  const http = management(admin.daemons, admin.store, connections.call, sessions, dashboard);
  const telegram = new Telegram(admin.store, sessions);
  let local: ReturnType<typeof shareCertificate>;
  function close() {
    telegram.close();
    http.endStreams();
    http.close();
    http.closeAllConnections();
    connections.close();
    wss.close();
    wss.closeAllConnections();
    try {
      local?.remove();
    } finally {
      admin.close();
    }
  }
  try {
    const bound = wss.address();
    if (bound && typeof bound !== "string" && loopback(bound.address)) {
      local = shareCertificate(dir, new URL(url), bound, config.tls.cert);
      if (local?.selfSigned) admin.daemons.localCertificate = local.name;
    }
    await listen(
      http,
      config.managementHost,
      config.managementPort,
      "management listener on --management-port",
      !!dev,
    );
    const address = http.address();
    if (address && typeof address !== "string" && !loopback(address.address))
      console.warn(
        "Warning: management is listening beyond loopback without a login. Anyone with access can read transcripts and workspace paths, provision and permanently delete daemons and execute software as connected daemon accounts.",
      );
    return { wss, http, close, url };
  } catch (error) {
    close();
    throw error;
  }
}
