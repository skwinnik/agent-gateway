import { attributed } from "./telegram/routes";
import type { Incoming } from "./telegram/normalize";
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
  piId,
  sessionLimits,
  RuntimeError,
  owner,
  sameOwner,
  type Instance,
  type Owner,
  type SessionBinding,
  type StartTurn,
  type TurnEvent,
  type Progress,
  type Permission,
  type ExecutionError,
} from "@agent-gateway/protocol";
import { HistoryError, type History } from "./history";
import type { QueuedMessage, Turn, McpPermission } from "./resources";

export function defaultTurn(turn: Turn): Turn {
  return { ...turn, tools: turn.tools.map(({ mcp: _mcp, ...tool }) => tool) };
}

type Row = Owner &
  Pick<
    Turn,
    | "requestId"
    | "userMessageId"
    | "state"
    | "createdAt"
    | "updatedAt"
    | "finishedAt"
    | "failure"
    | "stopReason"
    | "choiceBy"
  > & {
    sequence: number;
    readySequence: number | null;
    deadline: number;
    recoverBy: number | null;
    sessionRef: string | null;
    freshContext: number;
    confirmed: number;
    lostBinding: string | null;
  };
export class Turns {
  onProgress?: (row: Row, event: Extract<Progress, { kind: "text" | "tool" | "steered" }>) => void;
  constructor(
    private db: DatabaseSync,
    private history: History,
    private now: () => number,
  ) {
    history.onLock = (id) => {
      this.db.prepare("DELETE FROM queuedMessages WHERE conversationId=?").run(id);
      const row = this.db
        .prepare("SELECT * FROM turns WHERE conversationId=? AND finishedAt IS NULL")
        .get(id) as Row | undefined;
      if (row) this.cancelRow(row);
    };
  }
  private stamp() {
    return new Date(this.now()).toISOString();
  }
  row(turnId: string) {
    return this.db.prepare("SELECT * FROM turns WHERE turnId=?").get(turnId) as Row | undefined;
  }
  pending() {
    return this.db.prepare("SELECT * FROM turns WHERE finishedAt IS NULL").all() as Row[];
  }
  identity(row: Row): Owner {
    const { daemonId, instanceId, generation, conversationId, turnId, environmentRevision } = row;
    return owner.parse({
      daemonId,
      instanceId,
      generation,
      conversationId,
      turnId,
      environmentRevision,
    });
  }
  scoped(id: string, turnId: string) {
    const row = this.row(turnId);
    if (!row || row.conversationId !== id) throw new HistoryError("turn_not_found");
    return row;
  }
  list(id: string, include?: "mcp") {
    return (
      this.db.prepare("SELECT * FROM turns WHERE conversationId=? ORDER BY rowid").all(id) as Row[]
    ).map((r) => this.view(r, include));
  }
  view(row: Row, include?: "mcp"): Turn {
    const {
      conversationId,
      turnId,
      requestId,
      userMessageId,
      state,
      createdAt,
      updatedAt,
      finishedAt,
      stopReason,
      failure,
      choiceBy,
    } = row;
    const messageIds = this.db
      .prepare("SELECT messageId FROM turnMessages WHERE turnId=? ORDER BY rowid")
      .all(turnId)
      .map((m) => String(m.messageId));
    const tools = this.db
      .prepare("SELECT data,position FROM turnTools WHERE turnId=? ORDER BY rowid")
      .all(turnId)
      .map((t) => ({ ...JSON.parse(String(t.data)), position: t.position }));
    const permissions = this.db
      .prepare(
        "SELECT data FROM turnPermissions WHERE turnId=? AND resolution IS NULL AND expiresAt>? ORDER BY rowid",
      )
      .all(turnId, this.now())
      .map((p) => JSON.parse(String(p.data)));
    const turn = {
      conversationId,
      turnId,
      requestId,
      userMessageId,
      state,
      createdAt,
      updatedAt,
      finishedAt,
      stopReason,
      failure,
      choiceBy,
      messageIds,
      tools,
      permissions,
      freshContext: !!row.freshContext,
      promptAuthorized: row.readySequence !== null,
      reconnecting: row.recoverBy !== null,
    };
    return include === "mcp" ? turn : defaultTurn(turn);
  }
  private session(id: string) {
    return this.db
      .prepare(
        "SELECT id,bindingId,sessionId FROM agentSessions WHERE conversationId=? AND retiredAt IS NULL",
      )
      .get(id) as (SessionBinding & { id: string }) | undefined;
  }
  private text(id: string) {
    return String(this.db.prepare("SELECT text FROM messages WHERE messageId=?").get(id)!.text);
  }
  queue(id: string) {
    return this.db
      .prepare(
        "SELECT requestId,text FROM queuedMessages q WHERE conversationId=? AND NOT EXISTS(SELECT 1 FROM telegramInputs i WHERE i.requestId=q.requestId AND i.disposition='sent') ORDER BY position",
      )
      .all(id) as QueuedMessage[];
  }
  head(id: string) {
    return this.db
      .prepare(
        "SELECT requestId,text FROM queuedMessages WHERE conversationId=? ORDER BY position LIMIT 1",
      )
      .get(id) as QueuedMessage | undefined;
  }
  private existing(id: string, requestId: string, text: string) {
    const row = this.db
      .prepare("SELECT * FROM turns WHERE conversationId=? AND requestId=?")
      .get(id, requestId) as Row | undefined;
    if (row && this.text(row.userMessageId) !== text) throw new HistoryError("request_conflict");
    return row;
  }
  enqueue(id: string, message: QueuedMessage, internal = false) {
    return this.history.transaction(() => {
      const { requestId, text } = message;
      if (internal) this.history.control(id, requestId);
      else this.history.writable(id);
      if (this.existing(id, requestId, text)) return false;
      const idleQueue = !this.head(id);
      const duplicate = this.db
        .prepare("SELECT text FROM queuedMessages WHERE conversationId=? AND requestId=?")
        .get(id, requestId);
      if (duplicate) {
        if (duplicate.text !== text) throw new HistoryError("request_conflict");
        return false;
      }
      this.db
        .prepare("INSERT INTO queuedMessages(conversationId,requestId,text) VALUES(?,?,?)")
        .run(id, requestId, text);
      this.history.changed(id);
      // The reply may have finished while the browser was posting the next message.
      const last = this.db
        .prepare("SELECT stopReason FROM turns WHERE conversationId=? ORDER BY rowid DESC LIMIT 1")
        .get(id);
      return idleQueue && (!last || last.stopReason === "end_turn");
    });
  }
  removeQueued(id: string, requestId: string) {
    this.history.transaction(() => {
      this.history.control(id);
      if (
        this.db
          .prepare("SELECT 1 FROM telegramInputs WHERE requestId=? AND disposition='sent'")
          .get(requestId)
      )
        throw new HistoryError("turn_conflict");
      const { changes } = this.db
        .prepare("DELETE FROM queuedMessages WHERE conversationId=? AND requestId=?")
        .run(id, requestId);
      if (changes) {
        this.db
          .prepare(
            "UPDATE telegramInputs SET disposition='discarded' WHERE conversationId=? AND requestId=? AND disposition='queued'",
          )
          .run(id, requestId);
        this.history.changed(id);
      }
    });
  }
  submit(
    id: string,
    requestId: string,
    text: string,
    online: (daemonId: string) => Instance,
    internal = false,
  ) {
    return this.history.transaction(() => {
      const { daemonId, environmentRevision } = internal
        ? this.history.control(id, requestId)
        : this.history.writable(id);
      const existing = this.existing(id, requestId, text);
      if (existing) return { turn: this.view(existing), created: false };

      if (
        this.db.prepare("SELECT 1 FROM turns WHERE conversationId=? AND finishedAt IS NULL").get(id)
      )
        throw new HistoryError("turn_in_progress");
      const head = this.head(id);
      if (head) {
        if (requestId !== head.requestId) throw new HistoryError("queue_pending");
        if (text !== head.text) throw new HistoryError("request_conflict");
        // Remove the head only in the same commit that records its live turn.
        this.db
          .prepare("DELETE FROM queuedMessages WHERE conversationId=? AND requestId=?")
          .run(id, requestId);
      }
      const instance = online(daemonId);
      if (daemonId !== instance.daemonId) throw new RuntimeError("daemon_unavailable");
      const user = this.history.append(id, "user", text);
      const turnId = randomUUID();
      this.db
        .prepare(`INSERT INTO turns(turnId,conversationId,requestId,userMessageId,daemonId,generation,instanceId,
 environmentRevision,state,deadline,sessionRef,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?,?,'preparing',?,?,?,?)`)
        .run(
          turnId,
          id,
          requestId,
          user.messageId,
          daemonId,
          instance.generation,
          instance.instanceId,
          environmentRevision,
          this.now() + sessionLimits.turn,
          this.session(id)?.id ?? null,
          user.createdAt,
          user.createdAt,
        );
      this.db.prepare("INSERT INTO turnMessages VALUES(?,?,'user')").run(user.messageId, turnId);
      this.db.prepare("UPDATE telegramRoutes SET paused=0 WHERE conversationId=?").run(id);
      const admitted = this.db
        .prepare(
          "UPDATE telegramInputs SET disposition='started',turnId=?,messageId=? WHERE requestId=? AND conversationId=?",
        )
        .run(turnId, user.messageId, requestId, id);
      if (admitted.changes)
        this.db.prepare("INSERT INTO telegramLive(turnId) VALUES(?)").run(turnId);
      this.history.changed(id, turnId);
      return { turn: this.view(this.row(turnId)!), created: true };
    });
  }
  start(row: Row): StartTurn {
    const { workspace, runtimeId } = this.history.control(row.conversationId, row.requestId);
    const source = this.db
      .prepare("SELECT incoming FROM telegramInputs WHERE requestId=? AND conversationId=?")
      .get(row.requestId, row.conversationId);
    const session = this.session(row.conversationId);
    return {
      owner: this.identity(row),
      workspace,
      runtimeId,
      deadline: row.deadline,
      text: source
        ? attributed(JSON.parse(String(source.incoming)) as Incoming)
        : this.text(row.userMessageId),
      session: session ? { bindingId: session.bindingId, sessionId: session.sessionId } : null,
    };
  }
  private update(row: Row) {
    row.updatedAt = this.stamp();
    this.db
      .prepare(`UPDATE turns SET state=?,sequence=?,sessionRef=?,readySequence=?,deadline=?,recoverBy=?,choiceBy=?,lostBinding=?,
 confirmed=?,freshContext=?,updatedAt=?,finishedAt=?,stopReason=?,failure=? WHERE turnId=?`)
      .run(
        row.state,
        row.sequence,
        row.sessionRef,
        row.readySequence,
        row.deadline,
        row.recoverBy,
        row.choiceBy,
        row.lostBinding,
        row.confirmed,
        row.freshContext,
        row.updatedAt,
        row.finishedAt,
        row.stopReason,
        row.failure,
        row.turnId,
      );
    this.history.changed(row.conversationId, row.turnId);
  }
  private invalidate(row: Row) {
    row.choiceBy = null;
    this.db
      .prepare(
        "UPDATE turnPermissions SET resolution='cancelled' WHERE turnId=? AND resolution IS NULL",
      )
      .run(row.turnId);
  }
  steering(row: Row) {
    return (
      row.state === "running" &&
      !row.recoverBy &&
      row.deadline > this.now() &&
      !!this.db.prepare("SELECT supported FROM telegramSteering WHERE turnId=?").get(row.turnId)
        ?.supported
    );
  }
  correction(row: Row, inputId: string, outcome: "injected" | "promptRequired" | "unknown") {
    return this.history.transaction(() => {
      const i = this.db
        .prepare(
          "SELECT incoming FROM telegramInputs WHERE requestId=? AND originalTurn=? AND disposition='sent'",
        )
        .get(inputId, row.turnId);
      if (!i) return false;
      const id = row.conversationId;
      let messageId = null;
      if (outcome !== "promptRequired")
        this.db
          .prepare("DELETE FROM queuedMessages WHERE conversationId=? AND requestId=?")
          .run(id, inputId);
      if (outcome === "injected") {
        messageId = this.history.append(
          id,
          "user",
          (JSON.parse(String(i.incoming)) as Incoming).text,
        ).messageId;
        this.db
          .prepare("INSERT INTO turnMessages VALUES(?,?,?)")
          .run(messageId, row.turnId, "steer:" + inputId);
      }
      if (outcome === "unknown") {
        this.db.prepare("UPDATE telegramRoutes SET paused=1 WHERE conversationId=?").run(id);
        this.db
          .prepare("UPDATE agentSessions SET retiredAt=? WHERE id=?")
          .run(this.stamp(), row.sessionRef);
      }
      this.db
        .prepare("UPDATE telegramInputs SET disposition=?,messageId=?,turnId=? WHERE requestId=?")
        .run(
          outcome === "injected"
            ? "steered"
            : outcome === "promptRequired"
              ? "queued"
              : "uncertain",
          messageId,
          outcome === "promptRequired" ? null : row.turnId,
          inputId,
        );
      this.history.changed(id, row.turnId);
      return true;
    });
  }
  private finish(row: Row, state: Turn["state"], failure: ExecutionError | null = null) {
    this.invalidate(row);
    for (const input of this.db
      .prepare("SELECT requestId FROM telegramInputs WHERE originalTurn=? AND disposition='sent'")
      .all(row.turnId)) {
      // The daemon serializes a normal terminal event behind all accepted corrections.
      this.correction(
        row,
        String(input.requestId),
        state === "stopped" ? "promptRequired" : "unknown",
      );
    }
    if (row.stopReason !== "end_turn" || row.state === "cancelling")
      this.db
        .prepare("UPDATE telegramRoutes SET paused=1 WHERE conversationId=?")
        .run(row.conversationId);
    row.state = state;
    row.failure = failure;
    row.finishedAt = this.stamp();
    row.recoverBy = null;
  }
  private bind(row: Row, session: SessionBinding) {
    this.history.control(row.conversationId, row.requestId);
    const current = this.session(row.conversationId);
    if ((current?.id ?? null) !== row.sessionRef) throw new HistoryError("turn_conflict");
    if (row.confirmed) {
      if (row.lostBinding !== session.bindingId) throw new HistoryError("turn_conflict");
      this.db
        .prepare("UPDATE agentSessions SET retiredAt=? WHERE id=?")
        .run(this.stamp(), row.sessionRef);
      row.freshContext = 1;
    } else if (
      current &&
      (current.bindingId !== session.bindingId || current.sessionId !== session.sessionId)
    )
      throw new HistoryError("turn_conflict");
    if (!current || row.confirmed) {
      row.sessionRef = randomUUID();
      this.db
        .prepare("INSERT INTO agentSessions VALUES(?,?,?,?,?,?,?,NULL)")
        .run(
          row.sessionRef,
          row.conversationId,
          row.daemonId,
          row.environmentRevision,
          session.bindingId,
          session.sessionId,
          this.stamp(),
        );
    }
    row.readySequence = row.sequence;
    row.state = "running";
  }
  private append(row: Row, event: Extract<Progress, { kind: "text" }>) {
    const segment = this.db
      .prepare("SELECT count(*) n FROM turnMessages WHERE turnId=? AND part LIKE 'steer:%'")
      .get(row.turnId)?.n;
    const part =
      (segment ? String(segment) + ":" : "") +
      (event.messageId ? "id:" + event.messageId : "anonymous");
    const prior = this.db
      .prepare("SELECT messageId FROM turnMessages WHERE turnId=? AND part=?")
      .get(row.turnId, part);
    if (prior) {
      this.db
        .prepare("UPDATE messages SET text=text||? WHERE messageId=?")
        .run(event.text, prior.messageId);
      this.db
        .prepare("UPDATE conversations SET lastActivityAt=? WHERE conversationId=?")
        .run(this.stamp(), row.conversationId);
      return String(prior.messageId);
    } else {
      const message = this.history.append(row.conversationId, "assistant", event.text);
      this.db
        .prepare("INSERT INTO turnMessages VALUES(?,?,?)")
        .run(message.messageId, row.turnId, part);
      return message.messageId;
    }
  }
  private permissionPhase(row: Row) {
    if (row.state === "cancelling") return;
    row.state = this.db
      .prepare("SELECT 1 FROM turnPermissions WHERE turnId=? AND resolution IS NULL")
      .get(row.turnId)
      ? "awaiting_permission"
      : "running";
  }
  ask(turnId: string, p: McpPermission) {
    this.history.transaction(() => {
      const row = this.row(turnId);
      if (
        !row ||
        !["running", "awaiting_permission"].includes(row.state) ||
        row.recoverBy ||
        row.finishedAt ||
        p.expiresAt <= this.now()
      )
        throw new HistoryError("turn_conflict");
      this.db
        .prepare(
          "INSERT INTO turnPermissions(permissionId,turnId,data,expiresAt,origin) VALUES(?,?,?,?,'mcp')",
        )
        .run(p.permissionId, turnId, JSON.stringify(p), p.expiresAt);
      this.permissionPhase(row);
      this.update(row);
    });
  }
  revokeMcp(turnId: string, permissionId: string) {
    this.history.transaction(() => {
      const row = this.row(turnId);
      if (
        !row ||
        !this.db
          .prepare(
            "UPDATE turnPermissions SET resolution='cancelled' WHERE origin='mcp' AND permissionId=? AND turnId=? AND resolution IS NULL",
          )
          .run(permissionId, turnId).changes
      )
        return;
      if (!row.finishedAt) this.permissionPhase(row);
      this.update(row);
    });
  }
  apply({ owner: scope, sequence, event }: TurnEvent) {
    return this.history.transaction(() => {
      const row = this.row(scope.turnId);
      if (!row || !sameOwner(row, scope)) return;
      if (sequence <= row.sequence || row.finishedAt) return { row, accepted: false, gap: false };
      if (sequence !== row.sequence + 1) return { row, accepted: false, gap: true };
      if (event.kind === "ready" || event.kind === "lost") {
        if (row.state !== "preparing" || row.readySequence !== null) return;
      } else if (event.kind !== "failed" && event.kind !== "unknown" && !row.readySequence) return;
      const advanceQueue =
        event.kind === "stopped" && event.reason === "end_turn" && row.state !== "cancelling";
      row.sequence = sequence;
      switch (event.kind) {
        case "steered":
          if (this.correction(row, event.inputId, event.outcome) && event.outcome === "injected")
            this.onProgress?.(row, event);
          break;
        case "ready":
          this.bind(row, event.session);
          this.db
            .prepare("INSERT INTO telegramSteering VALUES(?,?)")
            .run(row.turnId, Number("steering" in event && event.steering));
          break;
        case "lost":
          if (!row.sessionRef || row.confirmed) return;
          row.state = "awaiting_context";
          row.lostBinding = event.bindingId;
          row.choiceBy = this.now() + sessionLimits.choice;
          break;
        case "text": {
          const localId = this.append(row, event);
          this.onProgress?.(row, { ...event, messageId: event.messageId ? localId : undefined });
          break;
        }
        case "tool": {
          const prefix = "gateway-mcp:";
          if (event.tool.toolCallId.startsWith(prefix)) {
            // Pi sends progress before and after the private RPC. Once Gateway
            // owns that call, a delayed update must not overwrite its outcome.
            if (
              !this.db
                .prepare("SELECT 1 FROM conversations WHERE conversationId=? AND runtimeId=?")
                .get(row.conversationId, piId) ||
              this.db
                .prepare("SELECT 1 FROM mcpCalls WHERE turnId=? AND requestId=?")
                .get(row.turnId, event.tool.toolCallId.slice(prefix.length))
            )
              break;
          }
          const prior = this.db
            .prepare("SELECT data FROM turnTools WHERE turnId=? AND toolCallId=?")
            .get(row.turnId, event.tool.toolCallId);
          const tool = {
            ...JSON.parse(String(prior?.data ?? "{}")),
            ...event.tool,
          };
          this.db
            .prepare(`INSERT INTO turnTools VALUES(?,?,?,(SELECT count(*) FROM turnMessages WHERE turnId=?))
 ON CONFLICT(turnId,toolCallId) DO UPDATE SET data=excluded.data`)
            .run(row.turnId, event.tool.toolCallId, JSON.stringify(tool), row.turnId);
          this.onProgress?.(row, { kind: "tool", tool });
          break;
        }
        case "permission": {
          const p = event.permission;
          if (row.state !== "cancelling" && p.expiresAt > this.now()) {
            this.db
              .prepare(
                "INSERT OR IGNORE INTO turnPermissions(permissionId,turnId,data,expiresAt) VALUES(?,?,?,?)",
              )
              .run(p.permissionId, row.turnId, JSON.stringify(p), p.expiresAt);
            this.permissionPhase(row);
          }
          break;
        }
        case "resolved":
          this.db
            .prepare(
              "UPDATE turnPermissions SET resolution=coalesce(resolution,'closed') WHERE turnId=? AND permissionId=? AND origin='runtime'",
            )
            .run(row.turnId, event.permissionId);
          this.permissionPhase(row);
          break;
        case "stopped":
          row.stopReason = event.reason;
          this.finish(row, "stopped");
          break;
        case "failed":
          this.finish(row, "failed", event.code);
          break;
        case "unknown":
          this.finish(row, "outcome_unknown");
          break;
      }
      this.update(row);
      return { row, accepted: true, gap: false, advanceQueue };
    });
  }

  claim?: (id: string, key: string, choice: string, actor?: string) => void;
  confirm(id: string, turnId: string, check: (row: Row) => void, actor?: string) {
    return this.history.transaction(() => {
      const row = this.scoped(id, turnId);
      if (
        row.state !== "awaiting_context" ||
        !row.choiceBy ||
        row.choiceBy <= this.now() ||
        row.deadline <= this.now()
      )
        throw new HistoryError("turn_conflict");
      this.history.control(id, row.requestId);
      check(row);
      row.state = "preparing";
      this.claim?.(id, turnId, "continue", actor);
      row.confirmed = 1;
      row.choiceBy = null;
      this.update(row);
      return row;
    });
  }
  decide(
    id: string,
    turnId: string,
    permissionId: string,
    optionId: string,
    check: (row: Row) => void,
    actor?: string,
  ) {
    return this.history.transaction(() => {
      const row = this.scoped(id, turnId);
      const choice = this.db
        .prepare("SELECT * FROM turnPermissions WHERE permissionId=? AND turnId=?")
        .get(permissionId, turnId);
      if (!choice) throw new HistoryError("permission_not_found");
      if (
        row.state !== "awaiting_permission" ||
        choice.resolution ||
        Number(choice.expiresAt) <= this.now() ||
        row.deadline <= this.now()
      )
        throw new HistoryError("permission_conflict");
      const data = JSON.parse(String(choice.data)) as Permission;
      if (!data.options.some((o) => o.optionId === optionId))
        throw new HistoryError("invalid_request");
      this.history.control(id, row.requestId);
      check(row);
      this.claim?.(id, permissionId, optionId, actor);
      this.db
        .prepare("UPDATE turnPermissions SET resolution='claimed' WHERE permissionId=?")
        .run(permissionId);
      this.permissionPhase(row);
      this.update(row);
      return { row, mcp: choice.origin === "mcp" };
    });
  }
  private cancelRow(row: Row) {
    this.db
      .prepare("UPDATE telegramRoutes SET paused=1 WHERE conversationId=?")
      .run(row.conversationId);
    this.invalidate(row);
    if (!row.readySequence) this.finish(row, "cancelled_before_send");
    else {
      row.state = "cancelling";
      row.deadline = Math.min(row.deadline, this.now() + sessionLimits.cancel + 1000);
    }
    this.update(row);
    this.history.cancelAfterCommit(row.turnId);
  }
  cancel(id: string, turnId: string, actor?: string, invalidated = false) {
    return this.history.transaction(() => {
      const row = this.scoped(id, turnId);
      if (row.finishedAt || row.state === "cancelling") throw new HistoryError("turn_conflict");
      if (
        !invalidated &&
        row.state === "awaiting_context" &&
        row.choiceBy &&
        row.choiceBy > this.now()
      )
        this.claim?.(id, turnId, "decline", actor);
      else if (actor) throw new HistoryError("turn_conflict");
      this.cancelRow(row);
      return this.view(row);
    });
  }
  disconnected(turnId: string, until: number | null) {
    this.history.transaction(() => {
      const row = this.row(turnId);
      if (!row || row.finishedAt || row.recoverBy === until) return;
      row.recoverBy = until;
      this.update(row);
    });
  }
  abandon(turnId: string, code: ExecutionError = "daemon_unavailable") {
    this.history.transaction(() => {
      const row = this.row(turnId);
      if (!row || row.finishedAt) return;
      if (row.readySequence) this.finish(row, "outcome_unknown");
      else this.finish(row, "failed", code);
      this.update(row);
      this.history.cancelAfterCommit(row.turnId);
    });
  }
  expire() {
    const now = this.now();
    for (const row of this.pending()) {
      if (row.choiceBy && row.choiceBy <= now) this.abandon(row.turnId, "context_expired");
      else if (row.deadline <= now || (row.recoverBy && row.recoverBy <= now))
        this.abandon(row.turnId, "timeout");
      else if (row.state === "awaiting_permission")
        this.history.transaction(() => {
          const { changes } = this.db
            .prepare(
              "UPDATE turnPermissions SET resolution='expired' WHERE turnId=? AND resolution IS NULL AND expiresAt<=?",
            )
            .run(row.turnId, now);
          if (changes) {
            this.permissionPhase(row);
            this.update(row);
          }
        });
    }
  }
}
