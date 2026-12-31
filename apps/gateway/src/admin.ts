import { chmodSync, lstatSync, mkdirSync, unlinkSync } from "node:fs";
import { createServer, request } from "node:http";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { endpoint } from "@agent-gateway/protocol";
import { Daemons, type Lookup } from "./daemons";
import { Store } from "./store";

export function operate(daemons: Daemons, args: string[]) {
  const [action, target, mode] = args;
  const issue = action === "create" || action === "reconnect";
  if (!target || args.length !== (issue ? 3 : 2)) throw Error("Invalid operation");
  function run() {
    switch (action) {
      case "create":
        return daemons.create({ name: target, mode });
      case "reconnect":
        return daemons.reconnect(target, mode);
      case "status":
        return daemons.detail(target);
      case "revoke":
        return daemons.revoke(target);
      default:
        throw Error("Invalid operation");
    }
  }
  const result = run();
  const { daemonId, name, state } = result;
  const info = JSON.stringify({ daemonId, name, state });
  return "command" in result ? info + "\n" + result.command : info;
}

function socket(dir: string, override?: string) {
  const stat = lstatSync(dir);
  if (!stat.isDirectory() || stat.uid !== process.getuid?.() || stat.mode & 0o077)
    throw Error("Private gateway directory required");
  return override ?? join(dir, "admin.sock");
}

export type DevelopmentAdmin = {
  root: string;
  socketPath: string;
  handle: (action: string, daemons: Daemons) => string | undefined;
};

export async function administer(
  dir: string,
  resolveUrl: () => Promise<string>,
  registration: Lookup,
  localDaemon?: string,
  development?: DevelopmentAdmin,
) {
  mkdirSync(dir, { mode: 0o700, recursive: true });
  const path = socket(dir, development?.socketPath);
  // A separate exclusive lock survives for the process lifetime. Only its owner
  // may remove a stale admin socket after a crash.
  const lock = new DatabaseSync(join(dir, "owner.lock"));
  let store: Store;
  let url: string;
  try {
    lock.exec("BEGIN EXCLUSIVE");
    url = endpoint.parse(await resolveUrl());
    store = new Store(join(dir, "gateway.db"));
  } catch (error) {
    lock.close();
    throw error;
  }
  const daemons = new Daemons(store, url, registration, localDaemon, development?.root);
  const server = createServer(async (req, res) => {
    try {
      let body = "";
      for await (const part of req) {
        body += part;
        if (body.length > 4096) throw Error();
      }
      const args: unknown = JSON.parse(body);
      if (!Array.isArray(args) || !args.every((arg) => typeof arg === "string")) throw Error();
      const result = development?.handle(args[0], daemons);
      res.end(result ?? operate(daemons, args));
    } catch {
      res.writeHead(400).end("Invalid operation or unknown daemon.");
    }
  });
  try {
    if (lstatSync(path, { throwIfNoEntry: false })?.isSocket()) unlinkSync(path);
    await new Promise<void>((resolve, reject) =>
      server.once("error", reject).listen(path, resolve),
    );
    chmodSync(path, 0o600);
  } catch (error) {
    server.close();
    store.close();
    lock.close();
    throw error;
  }
  return {
    store,
    daemons,
    close() {
      server.close();
      server.closeAllConnections();
      store.close();
      lock.close();
    },
  };
}

export function command(dir: string, args: string[], socketPath?: string) {
  return new Promise<string>((resolve, reject) => {
    const req = request(
      { socketPath: socket(dir, socketPath), method: "POST", agent: false },
      (res) => {
        let result = "";
        res.setEncoding("utf8").on("data", (chunk) => (result += chunk));
        res.on("end", () =>
          res.statusCode === 200 ? resolve(result) : reject(Error("Operation failed")),
        );
      },
    );
    req.on("error", reject);
    req.end(JSON.stringify(args));
  });
}
