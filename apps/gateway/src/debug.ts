import {
  DebugAssembly,
  debugLimits,
  debugDispatch,
  type SessionCommand,
  type Progress,
  matchesScope,
  piId,
  sameOwner,
  DebugFilter,
  providerSecrets,
  type DebugReply,
  type DebugScope,
  type Owner,
  type DebugRecord,
} from "@agent-gateway/protocol";
import type { SessionPeer } from "./endpoint";
import type { Store } from "./store";
import type { DebugEvent, DebugPayload, DebugReason } from "./debug-contract";
import { HistoryError } from "./history";

type Viewer = {
  boundary: string;
  live: boolean;
  push: (payload: DebugPayload) => void;
  end: () => void;
};
type Watch = {
  scope: DebugScope;
  peer: SessionPeer;
  viewers: Set<Viewer>;
  assembly: DebugAssembly;
  renew: number;
  expires: number;
  audience: Set<Viewer>;
  turns: Set<string>;
};
const rpc = { jsonrpc: "2.0" } as const;
export class DebugStreams {
  private watches = new Map<string, Watch>();
  constructor(
    private store: Store,
    private peers: Map<string, SessionPeer>,
    private registered: (id: string) => boolean,
  ) {}
  private binding(id: string) {
    try {
      return this.store.history.control(id);
    } catch (error) {
      if (error instanceof HistoryError && error.code === "conversation_not_found") throw error;
      return;
    }
  }
  subscribe(id: string, send: (event: DebugEvent) => void, end: () => void) {
    const binding = this.binding(id),
      peer = binding && this.peers.get(binding.daemonId);
    let sequence = 0;
    const viewer: Viewer = {
      boundary: crypto.randomUUID(),
      live: false,
      end,
      push: (payload) => send({ ...payload, conversationId: id, sequence: ++sequence }),
    };
    const unavailable = (reason: DebugReason) => {
      viewer.push({ type: "status", status: "unavailable", reason });
      end();
      return () => {};
    };
    if (!binding) return unavailable("binding_closed");
    if (!peer?.debug)
      return unavailable(
        this.registered(binding.daemonId) ? "unsupported_daemon" : "daemon_unavailable",
      );
    let watch = this.watches.get(id);
    if (
      watch &&
      (watch.peer !== peer || watch.scope.environmentRevision !== binding.environmentRevision)
    ) {
      this.stop(watch, "binding_closed");
      watch = undefined;
    }
    if (!watch) {
      if (this.watches.size >= 128) return unavailable("busy");
      const scope = {
        ...peer.identity,
        conversationId: id,
        environmentRevision: binding.environmentRevision,
        subscriptionId: crypto.randomUUID(),
      };
      const assembly = new DebugAssembly(scope, (turnId) =>
        this.broadcast(id, { type: "gap", reason: "loss", turnId }),
      );
      watch = {
        scope,
        peer,
        assembly,
        viewers: new Set(),
        audience: new Set(),
        renew: Date.now() + 10000,
        expires: Date.now() + debugLimits.lease,
        turns: new Set(),
      };
      this.watches.set(id, watch);
    }
    if (watch.viewers.size >= debugLimits.viewers) return unavailable("busy");
    watch.viewers.add(viewer);
    viewer.push({ type: "status", status: "connecting" });
    if (!this.request(watch, viewer.boundary)) this.stop(watch, "daemon_unavailable");
    return () => {
      if (!watch.viewers.delete(viewer)) return;
      watch.audience.delete(viewer);
      if (!watch.viewers.size) this.stop(watch);
    };
  }
  private request(watch: Watch, boundary: string) {
    try {
      return watch.peer.debug?.({
        ...rpc,
        method: "debug.subscribe",
        params: { ...watch.scope, boundary },
      });
    } catch {
      return false;
    }
  }
  private stop(watch: Watch, reason?: DebugReason) {
    const { scope } = watch;
    if (this.watches.get(scope.conversationId) !== watch) return;
    this.watches.delete(scope.conversationId);
    try {
      watch.peer.debug?.({ ...rpc, method: "debug.unsubscribe", params: scope });
    } catch {
      /* Lease will expire. */
    }
    for (const v of watch.viewers) {
      if (v.live && reason === "daemon_unavailable") v.push({ type: "gap", reason: "interrupted" });
      if (reason) v.push({ type: "status", status: "unavailable", reason });
      v.end();
    }
    watch.viewers.clear();
    watch.audience.clear();
  }
  disconnect(peer: SessionPeer) {
    for (const w of this.watches.values()) if (w.peer === peer) this.stop(w, "daemon_unavailable");
  }
  close() {
    for (const w of this.watches.values()) this.stop(w);
  }
  private valid(w: Watch) {
    const binding = this.binding(w.scope.conversationId);
    if (
      binding &&
      binding.daemonId === w.scope.daemonId &&
      binding.environmentRevision === w.scope.environmentRevision
    )
      return true;
    this.stop(w, "binding_closed");
    return false;
  }
  tick() {
    const now = Date.now();
    for (const w of this.watches.values()) {
      if (!this.valid(w)) continue;
      w.assembly.expire(now);
      if (now >= w.expires) this.stop(w, "daemon_unavailable");
      else if (now >= w.renew) {
        w.renew = now + 10000;
        // A dropped readiness frame must not strand a connecting viewer
        // while other viewers keep the shared lease alive.
        const waiting = [...w.viewers].filter((v) => !v.live);
        const boundaries = waiting.length ? waiting.map((v) => v.boundary) : [crypto.randomUUID()];
        if (boundaries.some((boundary) => !this.request(w, boundary)))
          this.stop(w, "daemon_unavailable");
      }
    }
  }
  private broadcast(id: string, payload: DebugPayload) {
    const w = this.watches.get(id);
    if (w) for (const v of w.viewers) if (v.live) v.push(payload);
  }
  private sample(w: Watch, viewer: Viewer, turnId?: string) {
    const id = w.scope.conversationId;
    const { history, turns } = this.store;
    const agent = history.agent(history.control(id).agentId);
    const active = turnId ?? turns.pending().find((t) => matchesScope(w.scope, t))?.turnId;
    if (active) this.remember(w, active);
    let filter: DebugFilter;
    try {
      filter = new DebugFilter(
        providerSecrets(
          agent.modelSelection ? this.store.providers.resolve(agent.modelSelection) : undefined,
        ),
      );
    } catch {
      viewer.push({ type: "gap", turnId: active, reason: "loss" });
      return;
    }
    viewer.push({
      type: "context",
      at: Date.now(),
      turnId: active,
      sample: turnId ? "dispatch" : "attachment",
      runtime: agent.runtimeId === piId ? "pi" : "external",
      agent: filter.instructions(agent.instructions),
      original: filter.instructions(history.instructions(id)),
      omitted: filter.omitted || undefined,
    });
  }
  private remember(w: Watch, id: string) {
    if (w.turns.size >= 8 && !w.turns.has(id)) w.turns.delete(w.turns.keys().next().value!);
    w.turns.add(id);
  }
  sent(owner: Owner, command: SessionCommand) {
    if (
      !this.watches.has(owner.conversationId) ||
      command.method === "sessions.hello" ||
      command.method === "sessions.reconcile"
    )
      return;
    if (command.method === "sessions.start" || command.method === "sessions.continue")
      this.dispatch(owner);
    const filter = new DebugFilter(
      providerSecrets("pi" in command.params ? command.params.pi : undefined),
    );
    this.exchange(owner, {
      source: "gateway",
      at: Date.now(),
      operation: command.method,
      direction: "out",
      rpcId: "id" in command ? command.id : undefined,
      phase: "id" in command ? "request" : "notification",
      data: debugDispatch(command, filter),
    });
  }
  progress(owner: Owner, event: Progress) {
    if (!this.watches.has(owner.conversationId) || event.kind === "text" || event.kind === "tool")
      return;
    this.exchange(owner, {
      source: "gateway",
      at: Date.now(),
      operation: "sessions.progress",
      direction: "in",
      phase: "notification",
      data: {
        status: event.kind,
        ...(event.kind === "stopped" && { reason: event.reason }),
        ...(event.kind === "failed" && { reason: event.code }),
        ...(event.kind === "steered" && { inputId: event.inputId, outcome: event.outcome }),
        ...(event.kind === "permission" && { permissionId: event.permission.permissionId }),
        ...(event.kind === "resolved" && { permissionId: event.permissionId }),
      },
    });
  }
  private dispatch(owner: Owner) {
    const w = this.watches.get(owner.conversationId);
    if (!w || !matchesScope(w.scope, owner) || !this.valid(w)) return;
    this.remember(w, owner.turnId);
    for (const viewer of w.viewers) if (viewer.live) this.sample(w, viewer, owner.turnId);
  }
  exchange(owner: Owner, record: DebugRecord) {
    const w = this.watches.get(owner.conversationId);
    if (w && matchesScope(w.scope, owner) && this.valid(w)) {
      this.broadcast(owner.conversationId, { type: "exchange", turnId: owner.turnId, record });
    }
  }
  receive(peer: SessionPeer, frame: DebugReply) {
    const p = frame.params,
      w = this.watches.get(p.conversationId);
    if (
      !w ||
      peer !== w.peer ||
      !matchesScope(w.scope, p) ||
      Date.now() >= w.expires ||
      !this.valid(w)
    )
      return;
    if (frame.method === "debug.ready") {
      w.expires = Date.now() + debugLimits.lease;
      for (const v of w.viewers)
        if (!v.live && v.boundary === frame.params.boundary) {
          v.live = true;
          v.push({ type: "status", status: "live" });
          this.sample(w, v);
        }
      return;
    }
    const { turnId } = frame.params,
      row = this.store.turns.row(turnId);
    if (!row || !sameOwner(row, frame.params) || !w.turns.has(turnId)) return;
    if (row.finishedAt && Date.now() > Date.parse(row.finishedAt) + debugLimits.assembly) {
      if (frame.method === "debug.gap")
        this.broadcast(p.conversationId, { type: "gap", turnId, reason: "loss" });
      return;
    }
    if (frame.method === "debug.gap") {
      this.broadcast(p.conversationId, { type: "gap", reason: "loss", turnId });
      return;
    }
    if (frame.params.index === 0) w.audience = new Set([...w.viewers].filter((v) => v.live));
    const record = w.assembly.push(frame.params);
    if (record) for (const v of w.audience) v.push({ type: "exchange", turnId, record });
  }
}
