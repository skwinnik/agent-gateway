import { randomUUID } from "node:crypto";
import {
  piId,
  type PiSettings,
  sameInstance,
  sameOwner,
  sessionLimits,
  type SessionReply,
  type SessionCommand,
  type Instance,
  type StartTurn,
  type Progress,
  type TurnEvent,
} from "@agent-gateway/protocol";
import type { Host } from "../local";
import { fingerprint } from "../runtimes/store";
import { Observers } from "./debug";
import { Pool, LostContext, type Prepared } from "./pool";
import { Prompt } from "./prompt";
import { failure } from "./client";
import type { ToolRpc } from "./tool-channel";

type Sender = (reply: SessionReply) => void;
type Status = Extract<SessionReply, { result: unknown }>["result"]["status"];
type Work = {
  start: StartTurn;
  abort: AbortController;
  sequence: number;
  acked: number;
  bytes: number;
  backlog: Map<number, { frame: TurnEvent; size: number }>;
  timer: NodeJS.Timeout;
  lease?: NodeJS.Timeout;
  choice?: NodeJS.Timeout;
  ready?: Prepared;
  prompt?: Prompt;
  lost?: string;
  done: boolean;
};
const rpc = { jsonrpc: "2.0" } as const;
export class Registry {
  readonly observers = new Observers(() => (this.send ? this.instance : undefined));
  private pool: Pool;
  private instanceId = randomUUID();
  private instance?: Instance;
  private send?: Sender;
  private rpc?: ToolRpc;
  private steering = false;
  private inputs = new Map<string, number>();
  private work = new Map<string, Work>();
  private seen = new Map<string, { hash: string; until: number }>();
  constructor(
    host: Host,
    private daemonId: string,
    private limits = sessionLimits,
  ) {
    this.pool = new Pool(host, limits, this.observers);
  }
  receive = (command: SessionCommand, send: Sender, steering = false, channel?: ToolRpc) => {
    if (command.method === "sessions.hello") {
      if (command.params.daemonId !== this.daemonId || this.send) return;
      if (this.instance && this.instance.generation !== command.params.generation) {
        void this.close();
        return;
      }
      this.instance = { ...command.params, instanceId: this.instanceId };
      this.steering = steering;
      this.rpc = channel;
      this.send = send;
      send({ ...rpc, method: "sessions.instance", params: this.instance });
      return;
    }
    const { owner } = command.params;
    if (!this.send || !this.instance || !sameInstance(this.instance, owner)) return;
    const work = this.work.get(owner.turnId);
    const respond = (status: Status) => {
      if ("id" in command) send({ ...rpc, id: command.id, result: { owner, status } });
    };
    if (work && !sameOwner(work.start.owner, owner)) return respond("rejected");
    if (command.method === "sessions.start") {
      const { pi, ...start } =
          "pi" in command.params ? command.params : { ...command.params, pi: undefined },
        hash = fingerprint(JSON.stringify(start)),
        now = Date.now();
      for (const [id, value] of this.seen) if (value.until <= now) this.seen.delete(id);
      const seen = this.seen.get(owner.turnId);
      if (seen || work) return respond(seen?.hash === hash ? "known" : "rejected");
      if (
        start.deadline <= now ||
        this.seen.size >= 10000 ||
        this.work.size >= 128 ||
        [...this.work.values()].some(
          (w) => !w.done && w.start.owner.conversationId === owner.conversationId,
        )
      )
        return respond("rejected");
      const lifetime = Math.min(start.deadline - now, this.limits.turn);
      const next: Work = {
        start,
        abort: new AbortController(),
        backlog: new Map(),
        sequence: 0,
        acked: 0,
        bytes: 0,
        done: false,
        timer: setTimeout(() => this.expire(next), lifetime),
      };
      this.work.set(owner.turnId, next);
      this.seen.set(owner.turnId, { hash, until: now + this.limits.turn + this.limits.recovery });
      respond("accepted");
      void this.prepare(next, undefined, pi);
      return;
    }
    if (!work) return respond("missing");
    switch (command.method) {
      case "sessions.reconcile": {
        const { sequence } = command.params;
        if (sequence < work.acked || sequence > work.sequence) return respond("missing");
        clearTimeout(work.lease);
        work.lease = undefined;
        this.ack(work, sequence);
        respond("known");
        for (const { frame } of work.backlog.values())
          send({ ...rpc, method: "sessions.progress", params: frame });
        return;
      }
      case "sessions.ack":
        this.ack(work, command.params.sequence);
        return;
      case "sessions.cancel":
        if (!work.done) {
          work.ready?.adapter?.clear();
          if (work.prompt) work.prompt.cancel();
          else this.drop(work);
        }
        return respond("accepted");
    }
    if (work.done || work.lease || Date.now() >= work.start.deadline) return respond("rejected");
    switch (command.method) {
      case "sessions.steer": {
        const p = command.params;
        const binding = work.ready?.binding;
        for (const [id, until] of this.inputs) if (until <= Date.now()) this.inputs.delete(id);
        if (
          !this.steering ||
          !work.prompt ||
          !binding ||
          p.session.bindingId !== binding.bindingId ||
          p.session.sessionId !== binding.sessionId ||
          p.deadline !== work.start.deadline ||
          this.inputs.size >= 10000
        )
          return respond("rejected");
        if (this.inputs.has(p.inputId)) return respond("known");
        this.inputs.set(p.inputId, p.deadline + this.limits.recovery);
        work.prompt.steer(p);
        return respond("accepted");
      }
      case "sessions.decide":
        return respond(
          work.prompt?.decide(command.params.permissionId, command.params.optionId)
            ? "accepted"
            : "rejected",
        );
      case "sessions.continue":
        if (
          (work.start.runtimeId === piId) !== "pi" in command.params ||
          !work.lost ||
          command.params.bindingId !== work.lost
        )
          return respond("rejected");
        clearTimeout(work.choice);
        work.lost = undefined;
        work.start.catalogId = "catalogId" in command.params ? command.params.catalogId : undefined;
        respond("accepted");
        void this.prepare(
          work,
          command.params.bindingId,
          "pi" in command.params ? command.params.pi : undefined,
        );
        return;
      case "sessions.prompt": {
        const { session, sequence } = command.params;
        const ready = work.ready;
        if (
          !ready ||
          work.prompt ||
          sequence !== work.sequence ||
          session.bindingId !== ready.binding.bindingId ||
          session.sessionId !== ready.binding.sessionId
        )
          return;
        this.ack(work, sequence);
        ready.retirePrevious?.();
        if (this.rpc && work.start.catalogId) ready.adapter?.activate(owner, session, this.rpc);
        const prompt = new Prompt(ready, (event) => this.publish(work, event), this.limits);
        work.prompt = prompt;
        void prompt.run(work.start.text).then((result) => {
          if (work.done) return;
          this.pool.release(owner.conversationId, result.kind !== "stopped");
          work.ready = undefined;
          this.finish(work, result);
        });
      }
    }
  };
  private async prepare(work: Work, fresh?: string, pi?: PiSettings) {
    try {
      const ready = await this.pool.prepare(work.start, work.abort.signal, fresh, pi, this.rpc);
      if (work.done) {
        this.pool.release(work.start.owner.conversationId, true);
        return;
      }
      work.ready = ready;
      this.publish(work, {
        kind: "ready",
        session: ready.binding,
        ...(this.steering && { steering: ready.evidence.compatible }),
      });
    } catch (error) {
      if (work.done) return;
      if (error instanceof LostContext && !fresh) {
        work.lost = error.bindingId;
        work.choice = setTimeout(() => this.expire(work, "context_expired"), this.limits.choice);
        this.publish(work, { kind: "lost", bindingId: error.bindingId });
      } else this.finish(work, { kind: "failed", code: failure(error) });
    }
  }
  private ack(work: Work, sequence: number) {
    if (sequence < work.acked || sequence > work.sequence) return;
    work.acked = sequence;
    for (const [n, entry] of work.backlog) {
      if (n > sequence) break;
      work.backlog.delete(n);
      work.bytes -= entry.size;
    }
    if (work.done && sequence === work.sequence) this.drop(work);
  }
  private publish(work: Work, event: Progress) {
    if (work.done) return;
    const frame = { owner: work.start.owner, sequence: work.sequence + 1, event };
    const message = { ...rpc, method: "sessions.progress" as const, params: frame };
    const size = Buffer.byteLength(JSON.stringify(message));
    // Even when progress fills the queue, retain the final accounting event.
    const terminal =
      event.kind === "unknown" || event.kind === "failed" || event.kind === "stopped";
    const limit = terminal ? this.limits.buffer : this.limits.buffer - 1024;
    if (size > this.limits.frame || work.bytes + size > limit) {
      if (terminal) {
        this.drop(work);
        return;
      }
      this.expire(work, "output_limit");
      return;
    }
    work.sequence++;
    work.bytes += size;
    work.backlog.set(frame.sequence, { frame, size });
    if (!work.lease) this.send?.(message);
  }
  private finish(work: Work, event: Progress) {
    if (work.done) return;
    this.publish(work, event);
    if (work.done) return;
    work.done = true;
    clearTimeout(work.timer);
    clearTimeout(work.choice);
    work.timer = setTimeout(() => this.drop(work), this.limits.recovery);
  }
  private expire(work: Work, code: "timeout" | "output_limit" | "context_expired" = "timeout") {
    if (work.done) return;
    this.finish(work, work.prompt ? { kind: "unknown" } : { kind: "failed", code });
    this.stop(work);
  }
  private stop(work: Work) {
    work.abort.abort();
    work.prompt?.cancel();
    if (work.ready) this.pool.release(work.start.owner.conversationId, true);
    work.ready = undefined;
  }
  private drop(work: Work) {
    clearTimeout(work.timer);
    clearTimeout(work.choice);
    clearTimeout(work.lease);
    work.done = true;
    this.work.delete(work.start.owner.turnId);
    this.stop(work);
  }
  disconnect() {
    this.observers.clear();
    this.send = undefined;
    this.rpc = undefined;
    for (const work of this.work.values()) {
      work.ready?.adapter?.clear();
      work.lease ??= setTimeout(() => this.drop(work), this.limits.recovery);
    }
  }
  async close() {
    this.observers.clear();
    this.send = undefined;
    for (const work of this.work.values()) this.drop(work);
    await this.pool.close();
  }
}
