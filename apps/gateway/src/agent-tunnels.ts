import { startAgentAhp } from "./agent-ahp.ts";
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
};

export function createAgentTunnels(): AgentTunnels {
  const current = new Map<string, Generation>();
  const retired = new Set<Generation>();
  let stopping = false;
  const dispose = (generation: Generation): void => {
    if (current.get(generation.identity.agentId) === generation)
      current.delete(generation.identity.agentId);
    clearTimeout(generation.expiry);
    generation.ahp?.dispose();
  };
  const terminate = (generation: Generation): void => {
    clearTimeout(generation.closeTimer);
    retired.delete(generation);
    generation.socket.terminate();
  };
  const retire = (generation: Generation, code: number): void => {
    dispose(generation);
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
    accept(identity, socket): boolean {
      if (
        !canAccept(identity.agentId) ||
        !Number.isFinite(identity.expiresAt) ||
        identity.expiresAt <= Date.now()
      )
        return false;
      const old = current.get(identity.agentId);
      if (old) retire(old, 4001);
      const generation: Generation = { identity, socket, phase: "initializing" };
      current.set(identity.agentId, generation);
      const closed = (): void => {
        dispose(generation);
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
      generation.ahp = startAgentAhp({
        socket,
        current: () => live(generation),
        ready: () => {
          if (live(generation)) generation.phase = "ready";
        },
        fail: (reason) => {
          if (live(generation)) retire(generation, reason === "timeout" ? 1011 : 1002);
        },
      });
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
    },
    shutdown(): void {
      if (stopping) return;
      stopping = true;
      for (const generation of current.values()) retire(generation, 1001);
      for (const generation of retired) terminate(generation);
    },
  };
}
