import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { RequestError, type NewSessionRequest } from "@agentclientprotocol/sdk";
import {
  sessionLimits,
  type SessionBinding,
  type StartTurn,
  type Definition,
} from "@agent-gateway/protocol";
import { z } from "zod";
import { writePrivate, type Host } from "../local";
import { readPrivateText, fingerprint } from "../runtimes/store";
import { LiveError, resolveRuntime } from "../runtimes/process";
import { client, type Client } from "./client";

function evidence(host: Host, id: string, definition: Definition) {
  const path = join(host.dir, "binding-" + id + ".json");
  const hash = fingerprint(
    JSON.stringify({
      ...definition,
      env: Object.entries(definition.env ?? {}).sort(([a], [b]) => a.localeCompare(b)),
    }),
  );
  try {
    const raw = readPrivateText(host, path, 4096);
    if (raw) {
      const saved = z.object({ hash: z.string(), id: z.uuidv4() }).parse(JSON.parse(raw));
      if (saved.hash === hash) return saved.id;
    }
    const next = randomUUID();
    writePrivate(path, JSON.stringify({ hash, id: next }));
    return next;
  } catch {
    throw new LiveError("invalid_config");
  }
}

type Slot = {
  live: Client;
  start: StartTurn;
  binding?: SessionBinding;
  canClose?: boolean;
  evidence?: Awaited<ReturnType<Client["initialize"]>>;
  idle?: NodeJS.Timeout;
};
export class LostContext extends Error {
  constructor(readonly bindingId: string) {
    super("Session unavailable");
  }
}
export class Pool {
  private slots = new Map<string, Slot>();
  private closing = new Set<Promise<void>>();
  private reserved = new Set<string>();
  private stopped = false;
  constructor(
    private host: Host,
    private limits = sessionLimits,
  ) {}

  private retire(id: string) {
    const slot = this.slots.get(id);
    if (!slot) return;
    this.slots.delete(id);
    clearTimeout(slot.idle);
    const work = this.closeSlot(slot).finally(() => this.closing.delete(work));
    this.closing.add(work);
    return work;
  }
  private async closeSlot({ live, canClose, binding, idle }: Slot) {
    if (idle && canClose && binding && !live.connection.signal.aborted) {
      try {
        await live.setup(
          () => live.connection.agent.request("session/close", { sessionId: binding.sessionId }),
          300,
        );
      } catch {
        /* Force cleanup even if close fails. */
      }
    }
    await live.close();
  }
  release(id: string, discard = false) {
    const slot = this.slots.get(id);
    if (!slot) return;
    if (discard || slot.live.connection.signal.aborted) {
      void this.retire(id);
      return;
    }
    slot.live.listen(undefined);
    clearTimeout(slot.idle);
    slot.idle = setTimeout(() => void this.retire(id), this.limits.idle);
    slot.idle.unref();
  }
  async close() {
    this.stopped = true;
    for (const id of this.slots.keys()) void this.retire(id);
    await Promise.all(this.closing);
  }

  async prepare(start: StartTurn, signal: AbortSignal, fresh?: string) {
    const { owner, session, workspace, runtimeId } = start;
    const id = owner.conversationId;
    const prior = this.slots.get(id);
    if (this.stopped || this.reserved.has(id) || (prior && !prior.idle))
      throw new LiveError("busy");
    this.reserved.add(id);
    try {
      const definition = resolveRuntime(this.host, runtimeId, workspace);
      const bindingId = evidence(this.host, runtimeId, definition);
      if (prior) {
        if (
          !fresh &&
          session &&
          session.bindingId === bindingId &&
          prior.binding?.bindingId === bindingId &&
          prior.binding.sessionId === session.sessionId &&
          prior.start.workspace === workspace &&
          prior.start.runtimeId === runtimeId &&
          prior.start.owner.daemonId === owner.daemonId &&
          prior.start.owner.environmentRevision === owner.environmentRevision &&
          !prior.live.connection.signal.aborted
        ) {
          clearTimeout(prior.idle);
          prior.idle = undefined;
          return {
            live: prior.live,
            binding: prior.binding,
            definition,
            evidence: prior.evidence!,
          };
        }
        await this.retire(id);
      }
      if (fresh && bindingId !== fresh) throw new LiveError("binding_changed");
      if (!fresh && session && bindingId !== session.bindingId) throw new LostContext(bindingId);
      if (this.slots.size + this.closing.size >= this.limits.processes) {
        const idle = [...this.slots].find(([, slot]) => slot.idle);
        if (idle) await this.retire(idle[0]);
        else if (this.closing.size) await Promise.race(this.closing);
      }
      signal.throwIfAborted();
      if (this.stopped || this.slots.size + this.closing.size >= this.limits.processes)
        throw new LiveError("busy");
      const live = client(this.host, definition, workspace);
      const slot: Slot = { live, start };
      this.slots.set(id, slot);
      const abort = () => live.fail("timeout");
      signal.addEventListener("abort", abort, { once: true });
      try {
        const binding = await live.setup(async () => {
          slot.evidence = await live.initialize();
          const { capabilities } = slot.evidence;
          slot.canClose = !!capabilities.sessionCapabilities?.close;
          const args: NewSessionRequest = { cwd: workspace, mcpServers: [] };
          const agent = live.connection.agent;
          if (!session || fresh) {
            const { sessionId } = await agent.request("session/new", args);
            if (!sessionId || sessionId.length > 2048 || sessionId.includes("\0"))
              throw new LiveError("protocol_error");
            return { bindingId, sessionId };
          }
          const method =
            capabilities.sessionCapabilities?.resume != null
              ? "session/resume"
              : capabilities.loadSession === true
                ? "session/load"
                : undefined;
          if (!method) throw new LostContext(bindingId);
          // No prompt handlers are installed during native history replay.
          try {
            await agent.request(method, { ...args, sessionId: session.sessionId });
          } catch (error) {
            if (
              error instanceof RequestError &&
              error.code === -32002 &&
              z.object({ sessionId: z.literal(session.sessionId) }).safeParse(error.data).success
            )
              throw new LostContext(bindingId);
            throw error;
          }
          return session;
        }, this.limits.setup);
        slot.binding = binding;
        return { live, binding, definition, evidence: slot.evidence! };
      } catch (error) {
        await this.retire(id);
        throw error;
      } finally {
        signal.removeEventListener("abort", abort);
      }
    } finally {
      this.reserved.delete(id);
    }
  }
}
export type Prepared = Awaited<ReturnType<Pool["prepare"]>>;
