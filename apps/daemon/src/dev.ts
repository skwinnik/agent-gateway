import { resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  activeGateway,
  gatewayUrl,
  provision,
  worktree,
  type Worktree,
} from "@agent-gateway/development";
import { daemonId, setupToken, RuntimeError } from "@agent-gateway/protocol";
import { localTLS } from "./certificate";
import { runCli } from "./cli";
import { diagnostic, Diagnostic } from "./connection";
import { createCliContainer } from "./container";
import { configure } from "./enroll";
import { launch } from "./launch";
import { account, readConfig } from "./local";

function argumentsForDevelopment(args: string[]) {
  try {
    const { values, positionals, tokens } = parseArgs({
      args,
      allowPositionals: true,
      tokens: true,
      options: { id: { type: "string" }, url: { type: "string" }, token: { type: "string" } },
    });
    const { id, url, token } = values;
    if (tokens.length !== Object.keys(values).length + positionals.length) throw Error();
    if (id !== undefined) daemonId.parse(id);
    if (url !== undefined || token !== undefined) {
      if (!id || !url || positionals.length) throw Error();
      setupToken.parse(token);
    }
    if (positionals.length && positionals[0] !== "runtimes") throw Error();
    return { id, url, token, positionals };
  } catch {
    throw new Diagnostic(
      "Run pnpm dev:daemon, use --id <manual-id>, or copy the complete foreground command from the dashboard.",
    );
  }
}

function recovery(id: string) {
  return `Check the daemon in this worktree. For replacement credentials run pnpm dev:gateway reconnect ${id} run. If deleted, stop the daemon and move its config.json aside.`;
}

async function current(tree: Worktree, signal: AbortSignal) {
  try {
    const info = await activeGateway(tree, signal);
    const url = gatewayUrl(info);
    const tls = localTLS(url, undefined, {
      directory: tree.gateway,
      fingerprint: info.fingerprint,
    });
    if (!tls) throw Error();
    return { url, tls, defaultId: info.defaultId };
  } catch {
    throw new Diagnostic(
      "Cannot verify this worktree's gateway. Run pnpm dev:gateway here and check its private certificate.",
    );
  }
}

export async function runDevelopment(root: string, args: string[], signal: AbortSignal) {
  const { id, url, token, positionals } = argumentsForDevelopment(args);
  const tree = worktree(root);
  if (positionals.length) {
    const container = createCliContainer(() => account(undefined, undefined, tree.daemon(id)));
    return runCli(positionals, container);
  }

  // Explicit replacements for the reserved ID must take the same lock as an ordinary start.
  const automatic = !id || id === (await current(tree, signal)).defaultId;
  const host = account(undefined, undefined, tree.daemon(automatic ? undefined : id));
  async function prepare() {
    const saved = readConfig(host);
    const info = await current(tree, signal);
    if (url !== undefined && url !== info.url)
      throw new Diagnostic("Wrong worktree or stale URL. Request a new command here.");
    if (
      (id && automatic !== (id === info.defaultId)) ||
      (saved && saved.daemonId !== (automatic ? info.defaultId : id))
    )
      throw new Diagnostic(
        "The saved binding no longer matches this worktree. Check the ID and move the retired config.json aside if deleted.",
      );
    if (saved && !token) return saved;
    if (!automatic && !token)
      throw new Diagnostic(
        "Unknown manual daemon. Copy its foreground command from the dashboard.",
      );
    let enrollmentId = id,
      secret = token;
    if (!id) {
      if (info.defaultId) throw new Diagnostic(recovery(info.defaultId));
      const result = await provision(tree, signal).catch(() => {
        throw new Diagnostic(
          "Could not confirm local provisioning. Check this worktree's gateway and retry pnpm dev:daemon.",
        );
      });
      enrollmentId = result.daemonId;
      secret = result.token;
    }
    if (!enrollmentId || !secret || !setupToken.safeParse(secret).success)
      throw new Diagnostic(enrollmentId ? recovery(enrollmentId) : "Missing enrollment command.");
    try {
      return await configure(
        host,
        { url: info.url, headers: [], token: secret, saved },
        signal,
        info.tls,
        enrollmentId,
      );
    } catch (error) {
      throw new Diagnostic(diagnostic(error) + " " + recovery(enrollmentId));
    }
  }
  await launch(
    host,
    {
      configure: prepare,
      resolve: () => current(tree, signal),
      recovery,
    },
    signal,
  );
}

if (import.meta.main) {
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    await runDevelopment(
      resolve(import.meta.dirname, "../../.."),
      process.argv.slice(2),
      controller.signal,
    );
  } catch (error) {
    if (!controller.signal.aborted) {
      console.error(
        error instanceof RuntimeError ? error.code + " " + error.message : diagnostic(error),
      );
      process.exitCode = 1;
    }
  } finally {
    process.off("SIGTERM", stop);
    process.off("SIGINT", stop);
  }
}
