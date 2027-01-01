import {
  accessSync,
  constants,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  unlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { StartTurn, SessionBinding } from "@agent-gateway/protocol";
import { assertPrivate, writePrivate, type Host } from "../local";
import { fingerprint, readPrivateText } from "../runtimes/store";
import { LiveError } from "../runtimes/process";

const record = z.strictObject({ cwd: z.string(), identity: z.string() });
type Directory = z.infer<typeof record>;

// Neither the opaque session ID nor a provider credential belongs in a path.
function locations(host: Host, start: StartTurn, bindingId: string, sessionId?: string) {
  const { daemonId, conversationId, environmentRevision } = start.owner;
  const scope = [daemonId, conversationId, environmentRevision, start.runtimeId, bindingId];
  return {
    prefix: join(
      realpathSync(tmpdir()),
      "agent-gateway-" + fingerprint(JSON.stringify(scope)) + "-",
    ),
    file: join(host.dir, "scratch-" + fingerprint(JSON.stringify([...scope, sessionId])) + ".json"),
  };
}

function inspect(host: Host, cwd: string) {
  const stat = lstatSync(cwd, { throwIfNoEntry: false });
  if (!stat) return;
  assertPrivate(host, stat, true);
  accessSync(cwd, constants.R_OK | constants.W_OK | constants.X_OK);
  return [stat.dev, stat.ino, stat.birthtimeMs].join(":");
}

function read(host: Host, file: string, prefix: string) {
  const saved = record.parse(JSON.parse(readPrivateText(host, file, 65536) ?? ""));
  if (!saved.cwd.startsWith(prefix) || !/^[a-zA-Z0-9]{6}$/.test(saved.cwd.slice(prefix.length)))
    throw Error();
  return saved;
}

function remove(host: Host, dir: Directory, file?: string) {
  try {
    const current = inspect(host, dir.cwd);
    if (current && current !== dir.identity) return;
    if (current) rmSync(dir.cwd, { recursive: true });
    if (file) unlinkSync(file);
  } catch {
    // Cleanup is best effort. Never follow a substituted directory.
  }
}

export function recoverScratch(host: Host, start: StartTurn, binding: SessionBinding): Directory {
  try {
    const { prefix, file } = locations(host, start, binding.bindingId, binding.sessionId);
    const saved = read(host, file, prefix);
    const current = inspect(host, saved.cwd);
    if (!current) {
      mkdirSync(saved.cwd, { mode: 0o700 });
      const identity = inspect(host, saved.cwd);
      if (!identity) throw Error();
      saved.identity = identity;
      writePrivate(file, JSON.stringify(saved));
    } else if (current !== saved.identity) throw Error();
    return saved;
  } catch {
    throw new LiveError("workspace_unavailable");
  }
}

export function allocateScratch(host: Host, start: StartTurn, bindingId: string) {
  try {
    const cwd = mkdtempSync(locations(host, start, bindingId).prefix);
    const identity = inspect(host, cwd);
    if (!identity) throw Error();
    const directory = { cwd, identity };
    return {
      ...directory,
      discard: () => remove(host, directory),
      bind(sessionId: string) {
        try {
          if (inspect(host, cwd) !== identity) throw Error();
          const { file } = locations(host, start, bindingId, sessionId);
          writePrivate(file, JSON.stringify(directory));
        } catch {
          throw new LiveError("workspace_unavailable");
        }
      },
    };
  } catch {
    throw new LiveError("workspace_unavailable");
  }
}

// A prompt authorizes the new binding only after Gateway has retired the old one.
export function scratchRetirement(host: Host, start: StartTurn, next: SessionBinding) {
  if (start.workspace !== "scratch" || !start.session) return;
  try {
    const { bindingId, sessionId } = start.session;
    const { prefix, file } = locations(host, start, bindingId, sessionId);
    const previous = read(host, file, prefix);
    const replaced = next.bindingId === bindingId && next.sessionId === sessionId;
    return () => remove(host, previous, replaced ? undefined : file);
  } catch {
    // Missing or unverifiable metadata cannot authorize removal.
    return;
  }
}
