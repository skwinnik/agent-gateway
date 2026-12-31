import { randomUUID } from "node:crypto";
import {
  RuntimeError,
  sameInstance,
  sameOwner,
  sessionLimits,
  type SessionReply,
  type SessionCommand,
  type Instance,
} from "@agent-gateway/protocol";
import type { SessionPeer, SessionListener } from "./endpoint";
import type { Store } from "./store";
import type { Turns } from "./turns";
import type { QueuedMessage } from "./resources";
import { HistoryError } from "./history";
type Row = ReturnType<Turns["scoped"]>;
const rpc = { jsonrpc: "2.0" } as const;
const request = () => ({ ...rpc, id: "s:" + randomUUID() });

export class Coordinator implements SessionListener {
  private peers = new Map<string, SessionPeer>();
  private calls = new Map<
    string,
    { peer: SessionPeer; method: string; turnId: string; expires: number }
  >();
  private timer: NodeJS.Timeout;
  private turns: Turns;
  changed?: (daemonId: string) => void;
  constructor(
    private store: Store,
    private registered: (id: string) => boolean,
    private now = Date.now,
  ) {
    this.turns = store.turns;
    store.history.onCancel = (id) => {
      const row = this.turns.row(id);
      if (row) this.control(row, "sessions.cancel");
    };
    this.timer = setInterval(() => this.tick(), 1000);
    this.timer.unref();
    for (const row of this.turns.pending())
      if (!row.recoverBy) this.turns.disconnected(row.turnId, this.now() + sessionLimits.recovery);
    this.turns.expire();
  }
  tick() {
    this.turns.expire();
    for (const [id, call] of this.calls)
      if (call.expires <= this.now()) {
        this.calls.delete(id);
        const row = this.turns.row(call.turnId);
        if (!row || row.finishedAt) continue;
        if (call.method === "sessions.reconcile") this.turns.abandon(row.turnId);
        else if (call.method !== "sessions.cancel") this.control(row, "sessions.reconcile");
      }
  }
  availability(id: string) {
    return !this.registered(id)
      ? "daemon_unavailable"
      : this.peers.has(id)
        ? "available"
        : "unsupported_daemon";
  }
  private online = (id: string): Instance => {
    const status = this.availability(id);
    if (status !== "available") throw new RuntimeError(status);
    return this.peers.get(id)!.identity;
  };
  private check = (row: Row) => {
    if (!sameInstance(row, this.online(row.daemonId)) || row.recoverBy)
      throw new RuntimeError("daemon_unavailable");
  };
  private deliver(row: Row, command: SessionCommand) {
    const peer = this.peers.get(row.daemonId);
    if (!peer || !sameInstance(row, peer.identity)) return false;
    if ("id" in command)
      this.calls.set(command.id, {
        peer,
        method: command.method,
        turnId: row.turnId,
        expires: this.now() + 10_000,
      });
    try {
      if (peer.send(command)) return true;
    } catch {
      // The socket may close after admission. Never replay a command.
    }
    if ("id" in command) this.calls.delete(command.id);
    return false;
  }
  private control(row: Row, method: "sessions.cancel" | "sessions.reconcile") {
    const owner = this.turns.identity(row);
    return this.deliver(
      row,
      method === "sessions.cancel"
        ? { ...request(), method, params: { owner } }
        : { ...request(), method, params: { owner, sequence: row.sequence } },
    );
  }
  enqueue(id: string, message: QueuedMessage) {
    if (this.turns.enqueue(id, message)) this.advanceQueue(id);
  }
  private advanceQueue(id: string) {
    const head = this.turns.head(id);
    if (!head) return;
    try {
      this.submit(id, head.requestId, head.text);
    } catch (error) {
      // Recheck the binding and host on every admission. Leave the queue paused on failure.
      if (!(error instanceof RuntimeError || error instanceof HistoryError)) throw error;
    }
  }
  resumeQueue(id: string, requestId: string) {
    this.store.history.writable(id);
    const head = this.turns.head(id);
    if (head?.requestId !== requestId) throw new HistoryError("turn_conflict");
    return this.submit(id, head.requestId, head.text).turn;
  }
  submit(id: string, requestId: string, text: string) {
    const admitted = this.turns.submit(id, requestId, text, this.online);
    if (admitted.created) {
      const row = this.turns.scoped(id, admitted.turn.turnId);
      if (
        row.state === "preparing" &&
        !this.deliver(row, {
          ...request(),
          method: "sessions.start",
          params: this.turns.start(row),
        })
      )
        this.turns.abandon(row.turnId);
    }
    return admitted;
  }
  confirm(id: string, turnId: string) {
    const row = this.turns.confirm(id, turnId, this.check);
    if (
      !this.deliver(row, {
        ...request(),
        method: "sessions.continue",
        params: { owner: this.turns.identity(row), bindingId: row.lostBinding! },
      })
    )
      this.turns.abandon(turnId);
    return this.turns.view(row);
  }
  decide(id: string, turnId: string, permissionId: string, optionId: string) {
    const row = this.turns.decide(id, turnId, permissionId, optionId, this.check);
    this.deliver(row, {
      ...request(),
      method: "sessions.decide",
      params: { owner: this.turns.identity(row), permissionId, optionId },
    });
    return this.turns.view(row);
  }
  connected(peer: SessionPeer) {
    const { daemonId } = peer.identity;
    this.peers.set(daemonId, peer);
    this.turns.expire();
    for (const row of this.turns.pending()) {
      if (row.daemonId !== daemonId) continue;
      if (!sameInstance(row, peer.identity) || !this.control(row, "sessions.reconcile"))
        this.turns.abandon(row.turnId);
    }
    this.changed?.(daemonId);
  }
  disconnected(peer: SessionPeer) {
    const { daemonId } = peer.identity;
    if (this.peers.get(daemonId) !== peer) return;
    this.peers.delete(daemonId);
    // A reply deadline belongs to the socket that sent the request. A new
    // registration reconciles from storage and has its own deadlines.
    for (const [id, call] of this.calls) if (call.peer === peer) this.calls.delete(id);
    for (const row of this.turns.pending()) {
      if (sameInstance(row, peer.identity) && !row.recoverBy)
        this.turns.disconnected(row.turnId, this.now() + sessionLimits.recovery);
    }
    this.changed?.(daemonId);
  }
  invalidated(id: string) {
    for (const row of this.turns.pending()) if (row.daemonId === id) this.turns.abandon(row.turnId);
  }
  private authorize(row: Row) {
    if (row.state !== "running" || row.sequence !== row.readySequence || row.finishedAt) return;
    if (row.deadline <= this.now() || (row.recoverBy && row.recoverBy <= this.now())) {
      this.turns.abandon(row.turnId, "timeout");
      return;
    }
    const { session, owner } = this.turns.start(row);
    if (
      session &&
      !this.deliver(row, {
        ...rpc,
        method: "sessions.prompt",
        params: { owner, sequence: row.sequence, session },
      })
    )
      this.turns.abandon(row.turnId);
  }
  receive(peer: SessionPeer, message: SessionReply) {
    if (this.peers.get(peer.identity.daemonId) !== peer) return;
    if ("result" in message) {
      const { owner, status } = message.result;
      const call = this.calls.get(message.id);
      const row = this.turns.row(owner.turnId);
      if (!row || !sameOwner(row, owner) || call?.peer !== peer || call.turnId !== row.turnId)
        return;
      this.calls.delete(message.id);
      if (row.finishedAt) return;
      if (call.method === "sessions.decide" || call.method === "sessions.cancel") return;
      if (status === "missing" || status === "rejected") {
        this.turns.abandon(owner.turnId);
        return;
      }
      if (call.method === "sessions.reconcile") {
        this.turns.disconnected(row.turnId, null);
        if (row.state === "cancelling") this.control(row, "sessions.cancel");
        else if (row.recoverBy) this.authorize(row);
      }
      return;
    }
    if (message.method !== "sessions.progress") return;
    const result = this.turns.apply(message.params);
    if (!result) return;
    const { row, accepted, gap } = result;
    if (gap) {
      if (
        ![...this.calls.values()].some(
          (call) => call.turnId === row.turnId && call.method === "sessions.reconcile",
        )
      )
        this.control(row, "sessions.reconcile");
      return;
    }
    if (!accepted && row.finishedAt && message.params.sequence > row.sequence) {
      this.control(row, "sessions.cancel");
      return;
    }
    if (
      message.params.event.kind === "ready" &&
      row.state === "running" &&
      row.sequence === message.params.sequence
    )
      this.authorize(row);
    else
      this.deliver(row, {
        ...rpc,
        method: "sessions.ack",
        params: { owner: message.params.owner, sequence: row.sequence },
      });
    if (result.advanceQueue) this.advanceQueue(row.conversationId);
  }
  close() {
    clearInterval(this.timer);
    this.store.history.onCancel = undefined;
    for (const peer of this.peers.values()) this.disconnected(peer);
    this.calls.clear();
  }
}
