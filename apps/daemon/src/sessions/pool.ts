import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { RequestError, type NewSessionRequest } from "@agentclientprotocol/sdk";
import {
  piId,
  mcpLimits,
  type McpDeclaration,
  type PiSettings,
  sessionLimits,
  type SessionBinding,
  type StartTurn,
} from "@agent-gateway/protocol";
import { z } from "zod";
import { writePrivate, type Host } from "../local";
import { readPrivateText, fingerprint } from "../runtimes/store";
import { LiveError, resolveRuntime } from "../runtimes/process";
import { AcpTrace } from "./trace";
import type { Observers } from "./debug";
import { failure, client, type Client } from "./client";
import { allocateScratch, recoverScratch, scratchRetirement } from "./workspace";
import type { Launch } from "../runtimes/builtin";
import { adapter, type Adapter } from "./adapter";
import type { ToolRpc } from "./tool-channel";

async function prepareTools(
  { owner, catalogId, runtimeId }: StartTurn,
  rpc: ToolRpc | undefined,
  signal: AbortSignal,
) {
  if (!catalogId) return;
  if (!rpc) throw new LiveError("protocol_error");
  const tools: McpDeclaration[] = [],
    names = new Set<string>();
  let bytes = 0;
  for (;;) {
    const page = await rpc(
      { method: "mcp.list", params: { owner, catalogId, offset: tools.length } },
      signal,
    );
    if (page.kind !== "page" || !page.tools.length) throw new LiveError("protocol_error");
    for (const tool of page.tools) {
      bytes += Buffer.byteLength(JSON.stringify(tool)) + 1;
      if (bytes > mcpLimits.catalog || tools.length >= mcpLimits.tools || names.has(tool.name))
        throw new LiveError("protocol_error");
      names.add(tool.name);
      tools.push(tool);
    }
    if (page.next === null) break;
    if (page.next !== tools.length) throw new LiveError("protocol_error");
  }
  signal.throwIfAborted();
  return adapter(catalogId, tools, runtimeId === piId);
}

function evidence(host: Host, id: string, definition: Launch) {
  const path = join(host.dir, "binding-" + id + ".json");
  const hash = fingerprint(
    JSON.stringify(
      "builtin" in definition
        ? definition
        : {
            ...definition,
            env: Object.entries(definition.env ?? {}).sort(([a], [b]) => a.localeCompare(b)),
          },
    ),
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

// Store only the delivery method. A recovered context prefix is already in
// the agent's history and must never be repeated, even after an upgrade.
function deliveryFile(host: Host, start: StartTurn, binding: SessionBinding) {
  return join(
    host.dir,
    "delivery-" +
      fingerprint(
        JSON.stringify([start.owner.conversationId, binding.bindingId, binding.sessionId]),
      ) +
      ".json",
  );
}

function delivery(host: Host, start: StartTurn, newSession: boolean, modes: readonly string[]) {
  if (!start.instructions) return;
  if (!newSession && start.session) {
    const path = deliveryFile(host, start, start.session);
    let saved: string | undefined;
    try {
      saved = readPrivateText(host, path, 64);
    } catch {
      throw new LiveError("invalid_config");
    }
    if (saved === "context") return "context";
    if (saved !== "native" || !modes.length) throw new LiveError("invalid_config");
  }
  if (!modes.length) return "context";
  if (!modes.includes(start.instructions.mode)) throw new LiveError("unsupported_instruction_mode");
  return "native";
}
type Slot = {
  adapter?: Adapter;
  scratchIdentity?: string;
  version?: string;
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
    private observers?: Observers,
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
  private async closeSlot({ live, canClose, binding, idle, adapter }: Slot) {
    adapter?.close();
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
    slot.adapter?.clear();
    if (discard || slot.live.connection.signal.aborted) {
      void this.retire(id);
      return;
    }
    slot.live.trace?.release();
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

  async prepare(
    start: StartTurn,
    signal: AbortSignal,
    fresh?: string,
    pi?: PiSettings,
    rpc?: ToolRpc,
  ) {
    const { owner, session, workspace, runtimeId } = start;
    const id = owner.conversationId;
    const prior = this.slots.get(id);
    if (this.stopped || this.reserved.has(id) || (prior && !prior.idle))
      throw new LiveError("busy");
    this.reserved.add(id);
    let allocation: ReturnType<typeof allocateScratch> | undefined;
    let provisional: Adapter | undefined;
    try {
      if ((runtimeId === piId) !== !!pi) {
        if (prior) await this.retire(id);
        throw new LiveError("invalid_config");
      }
      const definition = resolveRuntime(this.host, runtimeId, workspace);
      const bindingId = evidence(this.host, runtimeId, definition);
      const recovered =
        workspace === "scratch" && !fresh && session?.bindingId === bindingId
          ? recoverScratch(this.host, start, session)
          : undefined;
      if (prior) {
        if (
          !fresh &&
          session &&
          session.bindingId === bindingId &&
          prior.binding?.bindingId === bindingId &&
          prior.binding.sessionId === session.sessionId &&
          prior.version === pi?.version &&
          JSON.stringify(prior.start.instructions) === JSON.stringify(start.instructions) &&
          prior.start.workspace === workspace &&
          prior.scratchIdentity === recovered?.identity &&
          prior.start.runtimeId === runtimeId &&
          prior.start.owner.daemonId === owner.daemonId &&
          prior.start.owner.environmentRevision === owner.environmentRevision &&
          !prior.live.connection.signal.aborted
        ) {
          clearTimeout(prior.idle);
          prior.idle = undefined;
          prior.start = start;
          prior.live.trace?.reset(owner, definition, pi);
          prior.live.trace?.state("reuse", {
            delivery: "existing",
            sessionId: prior.binding.sessionId,
          });
          return {
            prefix: undefined,
            live: prior.live,
            adapter: prior.adapter,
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
      if (workspace === "scratch" && !recovered)
        allocation = allocateScratch(this.host, start, bindingId);
      const directory = recovered ?? allocation;
      const cwd = directory?.cwd ?? workspace;
      provisional = await prepareTools(start, rpc, signal);
      signal.throwIfAborted();
      if (this.stopped) throw new LiveError("busy");
      const trace = this.observers && new AcpTrace(this.observers, owner, definition, pi);
      trace?.state(fresh ? "replace" : session ? "recover" : "create", {});
      const live = client(
        this.host,
        definition,
        cwd,
        pi ? { settings: pi, conversationId: id, channel: provisional?.channel } : undefined,
        trace,
      );
      const slot: Slot = {
        adapter: provisional,
        live,
        start,
        version: pi?.version,
        scratchIdentity: directory?.identity,
      };
      pi = undefined;
      let prefix: string | undefined;
      this.slots.set(id, slot);
      provisional = undefined;
      live.connection.signal.addEventListener("abort", () => slot.adapter?.close(), { once: true });
      const abort = () => live.fail("timeout");
      signal.addEventListener("abort", abort, { once: true });
      try {
        const binding = await live.setup(async () => {
          slot.evidence = await live.initialize();
          trace?.state("initialize", { modes: slot.evidence.instructionModes });
          const { capabilities } = slot.evidence;
          slot.canClose = !!capabilities.sessionCapabilities?.close;
          const creating = !session || !!fresh;
          const methodOfDelivery = delivery(
            this.host,
            start,
            creating,
            slot.evidence.instructionModes,
          );
          trace?.state("setup", {
            delivery:
              methodOfDelivery === "context" && !creating
                ? "existing"
                : (methodOfDelivery ?? "absent"),
          });
          const args: NewSessionRequest = {
            cwd,
            mcpServers: slot.adapter ? [slot.adapter.descriptor] : [],
          };
          if (start.instructions && methodOfDelivery === "native")
            args.systemPrompt = {
              mode: start.instructions.mode === "append" ? "append" : "override",
              content: [{ type: "text", text: start.instructions.text }],
            };
          const agent = live.connection.agent;
          if (!session || fresh) {
            const { sessionId } = await agent.request("session/new", args);
            if (!sessionId || sessionId.length > 2048 || sessionId.includes("\0"))
              throw new LiveError("protocol_error");
            if (methodOfDelivery) {
              writePrivate(
                deliveryFile(this.host, start, { bindingId, sessionId }),
                methodOfDelivery,
              );
              if (methodOfDelivery === "context") prefix = start.instructions?.text;
            }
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
        const retirePrevious = fresh ? scratchRetirement(this.host, start, binding) : undefined;
        allocation?.bind(binding.sessionId);
        allocation = undefined;
        slot.binding = binding;
        return {
          prefix,
          live,
          adapter: slot.adapter,
          binding,
          definition,
          evidence: slot.evidence!,
          retirePrevious,
        };
      } catch (error) {
        trace?.state("setup", { outcome: error instanceof LostContext ? "lost" : failure(error) });
        await this.retire(id);
        throw error;
      } finally {
        signal.removeEventListener("abort", abort);
      }
    } finally {
      provisional?.close();
      allocation?.discard();
      this.reserved.delete(id);
    }
  }
}
export type Prepared = Awaited<ReturnType<Pool["prepare"]>>;
