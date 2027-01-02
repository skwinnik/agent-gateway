import {
  debugLimits,
  fragmentRecord,
  matchesScope,
  sameInstance,
  type DebugScope,
  type DebugControl,
  type DebugReply,
  type DebugRecord,
  type Owner,
  type Instance,
} from "@agent-gateway/protocol";
type Send = (frame: DebugReply) => boolean;
type Lease = {
  scope: DebugScope;
  expires: number;
  timer: NodeJS.Timeout;
  send: Send;
  lost?: string;
  retry?: NodeJS.Timeout;
};
export type Activation = (generation: string | null, ready: () => void) => void;

export class Observers {
  private leases = new Map<string, Lease>();
  private children = new Map<string, { owner: Owner; activate: Activation }>();
  constructor(private instance: () => Instance | undefined) {}
  receive = (frame: DebugControl, send: Send) => {
    const current = this.instance(),
      p = frame.params;
    if (!current || !sameInstance(p, current)) return;
    const previous = this.leases.get(p.conversationId);
    if (frame.method === "debug.unsubscribe") {
      if (previous && matchesScope(previous.scope, p)) this.remove(previous);
      return;
    }
    const { boundary, ...scope } = frame.params;
    if (previous && !matchesScope(previous.scope, scope)) this.remove(previous);
    if (previous) {
      clearTimeout(previous.timer);
      clearTimeout(previous.retry);
    }
    if (this.leases.size >= 128 && !this.leases.has(scope.conversationId)) return;
    const lease: Lease = {
      scope,
      send,
      expires: Date.now() + debugLimits.lease,
      timer: setTimeout(() => this.remove(lease), debugLimits.lease),
      lost: previous && matchesScope(previous.scope, scope) ? previous.lost : undefined,
    };
    lease.timer.unref();
    this.leases.set(scope.conversationId, lease);
    if (lease.lost) this.retry(lease);
    const child = this.children.get(scope.conversationId);
    const ready = () => {
      if (
        this.leases.get(scope.conversationId)?.scope.subscriptionId === scope.subscriptionId &&
        Date.now() < lease.expires
      )
        send({ jsonrpc: "2.0", method: "debug.ready", params: { ...scope, boundary } });
    };
    if (child && matchesScope(scope, child.owner)) child.activate(scope.subscriptionId, ready);
    else ready();
  };
  bind(owner: Owner, activate: Activation) {
    const child = { owner, activate };
    this.children.set(owner.conversationId, child);
    return () => {
      if (this.children.get(owner.conversationId) === child)
        this.children.delete(owner.conversationId);
    };
  }
  private remove(lease: Lease) {
    const id = lease.scope.conversationId;
    if (this.leases.get(id) !== lease) return;
    clearTimeout(lease.timer);
    clearTimeout(lease.retry);
    this.leases.delete(id);
    this.children.get(id)?.activate(null, () => {});
  }
  private active(owner: Owner) {
    const lease = this.leases.get(owner.conversationId);
    if (lease && Date.now() < lease.expires && matchesScope(lease.scope, owner)) return lease;
  }
  generation(owner: Owner) {
    return this.active(owner)?.scope.subscriptionId;
  }
  private retry(lease: Lease) {
    if (lease.retry) return;
    lease.retry = setTimeout(() => {
      lease.retry = undefined;
      if (!lease.lost || Date.now() >= lease.expires) return;
      try {
        if (
          lease.send({
            jsonrpc: "2.0",
            method: "debug.gap",
            params: { ...lease.scope, turnId: lease.lost, observationId: crypto.randomUUID() },
          })
        )
          lease.lost = undefined;
        else this.retry(lease);
      } catch {
        this.remove(lease);
      }
    }, 100);
    lease.retry.unref();
  }
  emit(owner: Owner, record: DebugRecord) {
    const lease = this.active(owner);
    if (!lease) return;
    try {
      if (lease.lost) {
        if (
          !lease.send({
            jsonrpc: "2.0",
            method: "debug.gap",
            params: { ...lease.scope, turnId: lease.lost, observationId: crypto.randomUUID() },
          })
        )
          return;
        lease.lost = undefined;
      }
      for (const frame of fragmentRecord(lease.scope, owner.turnId, record))
        if (!lease.send(frame)) {
          lease.lost = owner.turnId;
          this.retry(lease);
          break;
        }
    } catch {
      lease.lost = owner.turnId;
      this.retry(lease);
    }
  }
  clear() {
    for (const lease of this.leases.values()) this.remove(lease);
  }
}
