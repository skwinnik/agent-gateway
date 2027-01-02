import { DebugStreams } from "./debug";
import { attributed } from "./telegram/routes";
import { randomUUID } from "node:crypto";
import {
  RuntimeError,
  piId,
  mcpCommand,
  type McpRequest,
  type McpResult,
  type Instructions,
  sameInstance,
  sameOwner,
  sessionLimits,
  type SessionReply,
  type DebugReply,
  type SessionCommand,
  type Instance,
} from "@agent-gateway/protocol";
import type { SessionPeer, SessionListener } from "./endpoint";
import type { Store } from "./store";
import type { Turns } from "./turns";
import type { Agent, QueuedMessage } from "./resources";
import { HistoryError } from "./history";
import { Catalogs } from "./mcp/catalogs";
import { Invocations } from "./mcp/invocations";
type Row = ReturnType<Turns["scoped"]>;
const rpc = { jsonrpc: "2.0" } as const;
const request = () => ({ ...rpc, id: "s:" + randomUUID() });

export class Coordinator implements SessionListener {
  private catalogs: Catalogs;
  private invocations: Invocations;
  private peers = new Map<string, SessionPeer>();
  private calls = new Map<
    string,
    {
      peer: SessionPeer;
      method: SessionCommand["method"];
      started: number;
      turnId: string;
      expires: number;
      inputId?: string;
    }
  >();
  private timer: NodeJS.Timeout;
  private turns: Turns;
  readonly debug: DebugStreams;
  debugFrame(peer: SessionPeer, frame: DebugReply) {
    this.debug.receive(peer, frame);
  }
  changed?: (daemonId: string) => void;
  constructor(
    private store: Store,
    private registered: (id: string) => boolean,
    private now = Date.now,
  ) {
    this.turns = store.turns;
    this.catalogs = new Catalogs(store);
    this.invocations = new Invocations(
      store,
      now,
      (peer) => this.peers.get(peer.identity.daemonId) === peer,
    );
    this.debug = new DebugStreams(store, this.peers, registered);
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
    this.debug.tick();
    this.turns.expire();
    this.catalogs.prune();
    this.invocations.prune();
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
        started: performance.now(),
        inputId: command.method === "sessions.steer" ? command.params.inputId : undefined,
        turnId: row.turnId,
        expires: this.now() + 10_000,
      });
    try {
      if (peer.send(command)) {
        try {
          this.debug.sent(row, command);
        } catch {
          /* A diagnostic failure cannot undo an actual send. */
        }
        return true;
      }
    } catch {
      if (command.method === "sessions.steer") return true;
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
  steer(row: Row, inputId: string) {
    const peer = this.peers.get(row.daemonId);
    if (!peer?.steering || !sameInstance(peer.identity, row) || !this.turns.steering(row)) return;
    const { session, owner, deadline } = this.turns.start(row);
    if (!session) return;
    const text = attributed(this.store.routes.input(inputId)!);
    this.store.bots.db
      .prepare("UPDATE telegramInputs SET disposition='sent',turnId=? WHERE requestId=?")
      .run(row.turnId, inputId);
    this.store.history.afterCommit(() => {
      const current = this.turns.row(row.turnId);
      if (
        !current ||
        !this.turns.steering(current) ||
        !this.store.routes.canSteer(row.conversationId, inputId, row.turnId) ||
        this.peers.get(row.daemonId) !== peer ||
        !this.deliver(row, {
          ...request(),
          method: "sessions.steer",
          params: { owner, session, deadline, text, inputId },
        })
      )
        this.turns.correction(row, inputId, "promptRequired");
    });
  }
  private settings(agent: Agent, instructions?: Instructions) {
    if (!this.peers.get(agent.daemonId)?.mcp && this.store.mcp.enabled(agent.agentId))
      throw new RuntimeError("unsupported_daemon");
    if (
      (agent.runtimeId === piId || agent.workspace === "scratch" || instructions) &&
      !this.peers.get(agent.daemonId)?.assistants
    )
      throw new RuntimeError("unsupported_daemon");
    if (agent.runtimeId !== piId) return;
    if (!agent.modelSelection) throw new HistoryError("invalid_request");
    return this.store.providers.resolve(agent.modelSelection);
  }

  telegramFailure(agent: Agent, id?: string) {
    try {
      this.settings(agent, id ? this.store.history.instructions(id) : agent.instructions);
    } catch (error) {
      if (error instanceof RuntimeError || error instanceof HistoryError) return error.code;
      throw error;
    }
  }

  enqueue(id: string, message: QueuedMessage) {
    const { agentId } = this.store.history.writable(id);
    this.settings(this.store.history.agent(agentId), this.store.history.instructions(id));
    if (this.turns.enqueue(id, message)) this.advanceQueue(id);
  }
  private advanceQueue(id: string) {
    const route = this.store.routes.route(id);
    if (route) {
      if (route.paused || !this.store.routes.allowed(id)) return;
      this.store.routes.prune(id);
    }
    const head = this.turns.head(id);
    if (!head) return;
    try {
      this.admit(id, head.requestId, head.text, true);
    } catch (error) {
      if (route)
        this.store.bots.db
          .prepare("UPDATE telegramRoutes SET paused=1 WHERE conversationId=?")
          .run(id);
      // Recheck the binding and host on every admission. Leave the queue paused on failure.
      if (!(error instanceof RuntimeError || error instanceof HistoryError)) throw error;
    }
  }
  resumeQueue(id: string, requestId: string) {
    this.store.history.control(id, requestId);
    const head = this.turns.head(id);
    if (head?.requestId !== requestId) throw new HistoryError("turn_conflict");
    return this.admit(id, head.requestId, head.text, true).turn;
  }
  submit(id: string, requestId: string, text: string) {
    return this.admit(id, requestId, text, false);
  }
  admitTelegram(id: string, item: QueuedMessage) {
    if (!this.store.routes.allowed(id, item.requestId)) throw new HistoryError("source_read_only");
    return this.admit(id, item.requestId, item.text, true);
  }
  private admit(id: string, requestId: string, text: string, internal: boolean) {
    return this.store.history.transaction(() => {
      const admitted = this.turns.submit(id, requestId, text, this.online, internal);
      if (admitted.created) {
        const { turnId } = admitted.turn;
        // Reject unsupported peers and oversized or unusable payloads before committing admission.
        this.command(this.turns.scoped(id, turnId), false);
        this.store.history.afterCommit(() => this.start(this.turns.scoped(id, turnId)));
      }
      return admitted;
    });
  }
  private command(row: Row, continuing: boolean, dispatch = false) {
    this.check(row);
    const id = row.conversationId;
    const { agentId, environmentRevision } = this.store.history.control(id, row.requestId);
    if (environmentRevision !== row.environmentRevision)
      throw new HistoryError("conversation_read_only");
    const instructions = this.store.history.instructions(id);
    const pi = this.settings(this.store.history.agent(agentId), instructions);
    const catalogId = this.catalogs.prepare(row, agentId, dispatch);
    const launch = { ...(pi ? { runtimeId: piId, pi } : {}), ...(catalogId && { catalogId }) };
    const command = continuing
      ? {
          ...request(),
          method: "sessions.continue",
          params: { owner: this.turns.identity(row), bindingId: row.lostBinding, ...launch },
        }
      : {
          ...request(),
          method: "sessions.start",
          params: { ...this.turns.start(row), ...(instructions && { instructions }), ...launch },
        };
    const parsed = mcpCommand.safeParse(command);
    if (!parsed.success || Buffer.byteLength(JSON.stringify(command)) > sessionLimits.frame)
      throw new HistoryError("invalid_request");
    return parsed.data;
  }
  private start(row: Row, continuing = false) {
    if (row.state !== "preparing" || row.finishedAt) return;
    let command: SessionCommand;
    try {
      command = this.command(row, continuing, true);
    } catch (error) {
      this.turns.abandon(
        row.turnId,
        error instanceof HistoryError ? "invalid_config" : "daemon_unavailable",
      );
      return;
    }
    this.store.bots.db
      .prepare("UPDATE telegramInputs SET dispatched=1 WHERE requestId=? AND conversationId=?")
      .run(row.requestId, row.conversationId);
    if (!this.deliver(row, command)) this.turns.abandon(row.turnId);
  }
  confirm(id: string, turnId: string, actor?: string) {
    return this.store.history.transaction(() => {
      const row = this.turns.confirm(id, turnId, this.check, actor);
      this.command(row, true);
      this.store.history.afterCommit(() => this.start(row, true));
      return this.turns.view(row);
    });
  }
  decide(id: string, turnId: string, permissionId: string, optionId: string, actor?: string) {
    const { row, mcp } = this.turns.decide(id, turnId, permissionId, optionId, this.check, actor);
    if (mcp) {
      this.store.history.afterCommit(() =>
        this.invocations.decide(permissionId, optionId === "allow_once"),
      );
      return this.turns.view(row);
    }
    this.store.history.afterCommit(() =>
      this.deliver(row, {
        ...request(),
        method: "sessions.decide",
        params: { owner: this.turns.identity(row), permissionId, optionId },
      }),
    );
    return this.turns.view(row);
  }
  connected(peer: SessionPeer) {
    const { daemonId } = peer.identity;
    this.peers.set(daemonId, peer);
    this.turns.expire();
    for (const row of this.turns.pending()) {
      if (row.daemonId !== daemonId) continue;
      if (
        sameInstance(row, peer.identity) &&
        row.state === "preparing" &&
        this.store.bots.db
          .prepare(
            "SELECT 1 FROM telegramInputs WHERE requestId=? AND conversationId=? AND dispatched=0",
          )
          .get(row.requestId, row.conversationId) &&
        this.store.routes.allowed(row.conversationId, row.requestId)
      ) {
        this.turns.disconnected(row.turnId, null);
        this.start(this.turns.scoped(row.conversationId, row.turnId));
        continue;
      }
      if (!sameInstance(row, peer.identity) || !this.control(row, "sessions.reconcile"))
        this.turns.abandon(row.turnId);
    }
    this.changed?.(daemonId);
  }
  disconnected(peer: SessionPeer) {
    const { daemonId } = peer.identity;
    if (this.peers.get(daemonId) !== peer) return;
    this.debug.disconnect(peer);
    this.peers.delete(daemonId);
    this.invocations.prune();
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
      !this.peers.get(row.daemonId)?.mcp &&
      this.store.mcp.enabled(this.store.history.conversation(row.conversationId).agentId)
    ) {
      this.turns.abandon(row.turnId, "invalid_config");
      return;
    }
    if (!this.catalogs.bind(row)) {
      this.turns.abandon(row.turnId, "invalid_config");
      return;
    }
    if (
      !session ||
      !this.deliver(row, {
        ...rpc,
        method: "sessions.prompt",
        params: { owner, sequence: row.sequence, session },
      })
    )
      this.turns.abandon(row.turnId);
    else this.invocations.authorize(row.turnId, this.peers.get(row.daemonId)!);
  }
  async mcp(peer: SessionPeer, request: McpRequest, signal: AbortSignal): Promise<McpResult> {
    if (
      signal.aborted ||
      !peer.mcp ||
      this.peers.get(peer.identity.daemonId) !== peer ||
      !sameInstance(peer.identity, request.params.owner)
    )
      return { kind: "failure", reason: "denied" };
    if (request.method === "mcp.list") return this.catalogs.page(request.params, this.now());
    return this.invocations.call(peer, request, signal);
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
      if (call.method !== "sessions.hello" && call.method !== "sessions.reconcile")
        this.debug.exchange(owner, {
          source: "gateway",
          operation: call.method,
          phase: "response",
          direction: "in",
          at: Date.now(),
          rpcId: message.id,
          elapsedMs: performance.now() - call.started,
          data: { status },
        });
      if (row.finishedAt) return;
      if (call.inputId) {
        if (status === "rejected" || status === "missing")
          this.turns.correction(row, call.inputId, "promptRequired");
        return;
      }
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
    if (accepted) this.debug.progress(message.params.owner, message.params.event);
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
    this.debug.close();
    clearInterval(this.timer);
    this.store.history.onCancel = undefined;
    for (const peer of this.peers.values()) this.disconnected(peer);
    this.invocations.close();
    this.calls.clear();
  }
}
