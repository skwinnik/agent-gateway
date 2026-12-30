import { chmodSync, lstatSync, mkdirSync, unlinkSync } from "node:fs";
import { createServer, request } from "node:http";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { daemonId, endpoint } from "@agent-gateway/protocol";
import { version } from "../package.json";
import { Store } from "./store";

function quote(value: string) {
  return "'" + value.replaceAll("'", "'\\''") + "'";
}

export function operate(
  store: Store,
  url: string,
  online: (id: string) => boolean,
  args: string[],
) {
  const [action, target, mode] = args;
  const issue = action === "create" || action === "reconnect";
  if (
    !target ||
    !["create", "reconnect", "status", "revoke"].includes(action) ||
    args.length !== (issue ? 3 : 2) ||
    (issue && mode !== "run" && mode !== "setup")
  )
    throw Error("Invalid operation");
  if (action === "create" && (!target.trim() || target.length > 128 || /\p{Cc}/u.test(target)))
    throw Error("Invalid name");
  const id = action === "create" ? store.create(target) : daemonId.parse(target);
  if (action === "revoke") store.revoke(id);
  const { name, firstRegistration } = store.record(id);
  const state = online(id) ? "online" : firstRegistration === null ? "pending" : "offline";
  const info = JSON.stringify({ daemonId: id, name, state });
  if (!issue) return info;
  return (
    info +
    `\nnpx -y @skwinnik/agent-gateway-daemon@${version} ` +
    mode +
    " --url " +
    quote(url) +
    " --token " +
    quote(store.issue(id))
  );
}

function socket(dir: string) {
  const stat = lstatSync(dir);
  if (!stat.isDirectory() || stat.uid !== process.getuid?.() || stat.mode & 0o077)
    throw Error("Private gateway directory required");
  return join(dir, "admin.sock");
}

export async function administer(dir: string, url: string, online: (id: string) => boolean) {
  endpoint.parse(url);
  mkdirSync(dir, { mode: 0o700, recursive: true });
  const path = socket(dir);
  // A separate exclusive lock survives for the process lifetime. Only its owner
  // may remove a stale admin socket after a crash.
  const lock = new DatabaseSync(join(dir, "owner.lock"));
  lock.exec("BEGIN EXCLUSIVE");
  const store = new Store(join(dir, "gateway.db"));
  const server = createServer(async (req, res) => {
    try {
      let body = "";
      for await (const part of req) {
        body += part;
        if (body.length > 4096) throw Error();
      }
      const args: unknown = JSON.parse(body);
      if (!Array.isArray(args) || !args.every((arg) => typeof arg === "string")) throw Error();
      res.end(operate(store, url, online, args));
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
    close() {
      server.close();
      store.close();
      lock.close();
    },
  };
}

export function command(dir: string, args: string[]) {
  return new Promise<string>((resolve, reject) => {
    const req = request({ socketPath: socket(dir), method: "POST", agent: false }, (res) => {
      let result = "";
      res.setEncoding("utf8").on("data", (chunk) => (result += chunk));
      res.on("end", () =>
        res.statusCode === 200 ? resolve(result) : reject(Error("Operation failed")),
      );
    });
    req.on("error", reject);
    req.end(JSON.stringify(args));
  });
}
