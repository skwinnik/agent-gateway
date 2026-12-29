import { createObservationContext } from "./agent-observation.ts";
import type { AgentObservation, ObservationContext, Counts } from "./agent-observation.ts";
import type { TunnelSocket } from "./agent-ahp.ts";

export type AgentAdmission = Readonly<{ agentId: string; fingerprint: string; expiresAt: number }>;
type Generation = {
  identity: AgentAdmission;
  socket: TunnelSocket;
  phase: "initializing" | "ready";
  expiry?: ReturnType<typeof setTimeout>;
  closeTimer?: ReturnType<typeof setTimeout>;
  ahp?: { dispose(): void };
};
export type AgentTunnels = {
  canAccept(agentId: string): boolean;
  accept(identity: AgentAdmission, socket: TunnelSocket): boolean;
  phase(agentId: string): "initializing" | "ready" | undefined;
  disable(agentId: string): void;
  shutdown(): void;
  read(agentId: string): AgentObservation | undefined;
  interest(agentId: string, sessionURI: string, chatURI?: string): { dispose(): void } | undefined;
  stats(): Counts & { registrations: number };
};

export function createAgentTunnels(): AgentTunnels {
  const current = new Map<string, Generation>();
  const retired = new Set<Generation>();
  let stopping = false;
  type Cache = {
    identity: AgentAdmission;
    context: ObservationContext;
    timer?: ReturnType<typeof setTimeout>;
    disconnected?: number;
  };
  const caches = new Map<string, Cache>();
  const drop = (id: string): void => {
    const cache = caches.get(id);
    if (!cache) return;
    clearTimeout(cache.timer);
    cache.context.revoke();
    caches.delete(id);
  };
  const stats = (): Counts & { registrations: number } => {
    const result = { registrations: caches.size, sessions: 0, subscriptions: 0, bytes: 0 };
    for (const c of caches.values()) {
      const n = c.context.counts();
      result.sessions += n.sessions;
      result.subscriptions += n.subscriptions;
      result.bytes += n.bytes;
    }
    return result;
  };
  const prune = (): void => {
    for (const [id, c] of caches)
      if (
        Date.now() >= c.identity.expiresAt ||
        (c.disconnected !== undefined && Date.now() - c.disconnected >= 300000)
      )
        drop(id);
  };
  const retain = (id: string): void => {
    const c = caches.get(id);
    if (!c) return;
    if (!c.context.resumable()) {
      drop(id);
      return;
    }
    c.disconnected = Date.now();
    clearTimeout(c.timer);
    c.timer = setTimeout(
      () => drop(id),
      Math.max(0, Math.min(300000, c.identity.expiresAt - Date.now())),
    );
  };
  const dispose = (generation: Generation): void => {
    if (current.get(generation.identity.agentId) === generation)
      current.delete(generation.identity.agentId);
    clearTimeout(generation.expiry);
    generation.ahp?.dispose();
    generation.ahp = undefined;
  };
  const terminate = (generation: Generation): void => {
    clearTimeout(generation.closeTimer);
    retired.delete(generation);
    generation.socket.terminate();
  };
  const retire = (generation: Generation, code: number): void => {
    dispose(generation);
    if (code === 4003 || code === 1001) drop(generation.identity.agentId);
    else if (!current.has(generation.identity.agentId)) retain(generation.identity.agentId);
    if (retired.has(generation)) return;
    // Retired sockets have no authority, and cannot retain unbounded resources.
    if (retired.size >= 64) {
      const oldest = retired.values().next().value;
      if (oldest) terminate(oldest);
    }
    retired.add(generation);
    generation.closeTimer = setTimeout(() => terminate(generation), 2000);
    generation.socket.close(code);
  };
  const live = (generation: Generation): boolean => {
    if (stopping || current.get(generation.identity.agentId) !== generation) return false;
    if (generation.socket.readyState !== undefined && generation.socket.readyState !== 1) {
      retire(generation, 1000);
      return false;
    }
    if (Date.now() >= generation.identity.expiresAt) {
      retire(generation, 4003);
      return false;
    }
    return true;
  };
  const armExpiry = (generation: Generation): void => {
    generation.expiry = setTimeout(
      () => {
        if (live(generation)) armExpiry(generation);
      },
      Math.min(2147483647, Math.max(0, generation.identity.expiresAt - Date.now())),
    );
  };
  const canAccept = (agentId: string): boolean =>
    !stopping && (current.has(agentId) || current.size < 256);
  return {
    canAccept,
    stats,
    read(agentId) {
      prune();
      const generation = current.get(agentId);
      if (generation) live(generation);
      return caches.get(agentId)?.context.read();
    },
    interest(agentId, sessionURI, chatURI) {
      prune();
      const generation = current.get(agentId);
      if (!generation || !live(generation)) return;
      return caches.get(agentId)?.context.interest(sessionURI, chatURI);
    },
    accept(identity, socket): boolean {
      if (
        !canAccept(identity.agentId) ||
        !Number.isFinite(identity.expiresAt) ||
        identity.expiresAt <= Date.now()
      )
        return false;
      const old = current.get(identity.agentId);
      if (old) retire(old, 4001);
      prune();
      let cache = caches.get(identity.agentId);
      if (cache && cache.identity.fingerprint !== identity.fingerprint) {
        drop(identity.agentId);
        cache = undefined;
      }
      if (!cache) {
        const context = createObservationContext(identity.agentId, (projected) => {
          const total = (): ReturnType<typeof stats> => {
            const n = stats();
            const own = caches.get(identity.agentId)?.context.counts();
            if (own) {
              n.bytes += projected.bytes - own.bytes;
              n.sessions += projected.sessions - own.sessions;
              n.subscriptions += projected.subscriptions - own.subscriptions;
            }
            return n;
          };
          let n = total();
          for (const [id, c] of caches) {
            if (n.bytes <= 67108864 && n.sessions <= 16384 && n.subscriptions <= 2048) break;
            if (id !== identity.agentId && c.disconnected !== undefined) {
              drop(id);
              n = total();
            }
          }
          return n.bytes <= 67108864 && n.sessions <= 16384 && n.subscriptions <= 2048;
        });
        cache = { identity, context };
        caches.set(identity.agentId, cache);
      }
      cache.identity = identity;
      clearTimeout(cache.timer);
      cache.disconnected = undefined;
      const context = cache.context;
      const generation: Generation = { identity, socket, phase: "initializing" };
      current.set(identity.agentId, generation);
      const closed = (): void => {
        const wasCurrent = current.get(identity.agentId) === generation;
        dispose(generation);
        if (wasCurrent) retain(identity.agentId);
        clearTimeout(generation.closeTimer);
        retired.delete(generation);
        socket.off("close", closed);
        socket.off("error", failed);
      };
      const failed = (): void => {
        if (live(generation)) retire(generation, 1002);
      };
      socket.on("close", closed);
      socket.on("error", failed);
      armExpiry(generation);
      generation.ahp = context.connect(
        socket,
        () => live(generation),
        () => {
          if (live(generation)) generation.phase = "ready";
        },
        (reason) => {
          if (live(generation)) retire(generation, reason === "protocol" ? 1002 : 1011);
        },
      );
      // A synchronous send failure can retire before the handler is returned.
      if (!live(generation)) generation.ahp.dispose();
      return true;
    },
    phase(agentId) {
      const generation = current.get(agentId);
      return generation && live(generation) ? generation.phase : undefined;
    },
    disable(agentId): void {
      const generation = current.get(agentId);
      if (generation) retire(generation, 4003);
      drop(agentId);
    },
    shutdown(): void {
      if (stopping) return;
      stopping = true;
      for (const generation of current.values()) retire(generation, 1001);
      for (const generation of retired) terminate(generation);
      for (const id of caches.keys()) drop(id);
    },
  };
}
