import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { z } from "zod";

const daemonId = z.uuidv4();
export const developmentInfo = z.strictObject({
  root: z.string(),
  port: z.int().min(1).max(65535),
  managementPort: z.int().min(1).max(65535),
  fingerprint: z.string().min(1),
  defaultId: daemonId.nullable(),
});
export const provisioned = z.strictObject({ daemonId, token: z.string().min(1).optional() });
export type DevelopmentInfo = z.infer<typeof developmentInfo>;
export type Worktree = ReturnType<typeof worktree>;

function privateDirectory(dir: string) {
  try {
    mkdirSync(dir, { mode: 0o700 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  const stat = lstatSync(dir);
  if (!stat.isDirectory() || stat.uid !== process.getuid?.() || stat.mode & 0o077)
    throw Error("Development storage must be a private directory owned by this user.");
  return dir;
}

// Pre-create SQLite databases so the database and its journal inherit private modes
// without changing the umask inherited by ACP children.
export function privateDatabases(dir: string, names: string[]) {
  for (const name of names) {
    const path = join(dir, name);
    try {
      writeFileSync(path, "", { mode: 0o600, flag: "wx" });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.uid !== process.getuid?.() || stat.mode & 0o077 || stat.nlink !== 1)
      throw Error("Development databases must be private files owned by this user.");
  }
}

export function worktree(directory: string) {
  const root = realpathSync(directory);
  if (/\p{Cc}/u.test(root)) throw Error("Development requires a single-line checkout path.");
  const state = privateDirectory(join(root, ".dev"));
  function sockets(profile: string) {
    // Unix socket paths include the entire directory prefix (104 bytes on macOS).
    const id = createHash("sha256")
      .update(root)
      .update("\0")
      .update(profile)
      .digest("hex")
      .slice(0, 32);
    return privateDirectory(join("/tmp", `agent-gateway-${process.getuid!()}-${id}`));
  }
  return {
    root,
    gateway: privateDirectory(join(state, "gateway")),
    admin: join(sockets("gateway"), "admin.sock"),
    daemon(id?: string) {
      const profile = id === undefined ? "daemon" : daemonId.parse(id);
      const dir = privateDirectory(
        join(id === undefined ? state : privateDirectory(join(state, "manual")), profile),
      );
      privateDatabases(dir, ["command.lock", "runtime.lock", "runtimes.lock"]);
      const socketDir = sockets(profile);
      return {
        dir,
        socket: join(socketDir, "status.sock"),
        runtimeSocket: join(socketDir, "runtimes.sock"),
      };
    },
  };
}
export function gatewayUrl({ port }: Pick<DevelopmentInfo, "port">) {
  return `wss://127.0.0.1:${port}/ws`;
}

async function invoke(tree: Worktree, action: string, signal?: AbortSignal) {
  const stat = lstatSync(tree.admin);
  if (!stat.isSocket() || stat.uid !== process.getuid?.() || stat.mode & 0o077)
    throw Error("Unsafe development socket.");
  const body = await new Promise<string>((resolve, reject) => {
    const req = request({ socketPath: tree.admin, method: "POST", agent: false, signal }, (res) => {
      let text = "";
      res.setEncoding("utf8").on("data", (chunk) => {
        text += chunk;
        if (text.length > 16384) res.destroy(Error("Development response too large."));
      });
      res.on("error", reject);
      res.on("end", () =>
        res.statusCode === 200 ? resolve(text) : reject(Error("Development gateway unavailable.")),
      );
    });
    req.setTimeout(3000, () => req.destroy(Error("Development gateway timed out.")));
    req.on("error", reject);
    req.end(JSON.stringify([action]));
  });
  return JSON.parse(body) as unknown;
}

export async function activeGateway(tree: Worktree, signal?: AbortSignal) {
  const info = developmentInfo.parse(await invoke(tree, "development.info", signal));
  if (info.root !== tree.root) throw Error("Wrong worktree.");
  return info;
}

export async function provision(tree: Worktree, signal: AbortSignal) {
  return provisioned.parse(await invoke(tree, "development.provision", signal));
}
