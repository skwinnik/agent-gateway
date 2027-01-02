import { randomUUID } from "node:crypto";
import {
  mcpLimits,
  sameOwner,
  sessionLimits,
  type McpRequest,
  type McpResult,
} from "@agent-gateway/protocol";
import { mcpPermission } from "../resources";
import type { SessionPeer } from "../endpoint";
import type { Store } from "../store";
import type { McpTool } from "./contract";
import { validateTools, invoke, containsSecret } from "./http";

type Call = Extract<McpRequest, { method: "mcp.call" }>;
type CallState =
  | "pending"
  | "sent"
  | "completed"
  | Extract<McpResult, { kind: "failure" }>["reason"];
type Target = {
  serverId: string;
  server: string;
  definition: string;
  configVersion: string;
  revision: string;
  catalogRevision: string;
  level: "allow" | "ask";
};
const denied = { kind: "failure", reason: "denied" } as const;
const unsafeReview =
  /[\p{Cf}\p{Zl}\p{Zp}]|\bbearer\s+|(?:password|credential|secret|token|api[_-]?key|authorization)"?\s*[:=]|\b(?:dk|st)_[\w-]{43}/iu;
type Flight = {
  turnId: string;
  id: string;
  check: () => void;
  abort: AbortController;
  permissionId?: string;
  expires?: number;
  sent?: boolean;
};

export class Invocations {
  private flights = new Set<Flight>();
  private reviews = new Map<string, (approved: boolean) => void>();
  decide(permissionId: string, allow: boolean) {
    this.reviews.get(permissionId)?.(allow);
  }
  private async review(
    flight: Flight,
    target: Target & { deadline: number },
    tool: McpTool,
    args: Record<string, unknown>,
    signal: AbortSignal,
  ) {
    const { turnId } = flight;
    const text = JSON.stringify(args);
    if (Buffer.byteLength(text) > 2048 || unsafeReview.test(text + target.server + tool.name))
      return false;
    const permissionId = randomUUID(),
      expiresAt = Math.min(target.deadline, this.now() + sessionLimits.choice);
    const p = mcpPermission.parse({
      permissionId,
      expiresAt,
      origin: "mcp",
      server: target.server,
      remoteTool: tool.name,
      arguments: text,
      tool: { toolCallId: permissionId, title: target.server + " / " + tool.name, kind: "other" },
      options: [
        { optionId: "allow_once", kind: "allow_once", name: "Allow once" },
        { optionId: "reject_once", kind: "reject_once", name: "Reject once" },
      ],
    });
    flight.permissionId = permissionId;
    flight.expires = expiresAt;
    return new Promise<boolean>((resolve) => {
      const stop = () => finish(false);
      const timer = setTimeout(stop, Math.max(1, expiresAt - this.now()));
      const finish = (allow: boolean) => {
        if (!this.reviews.delete(permissionId)) return;
        clearTimeout(timer);
        signal.removeEventListener("abort", stop);
        flight.permissionId = undefined;
        if (!allow) this.store.turns.revokeMcp(turnId, permissionId);
        resolve(allow && this.now() < expiresAt);
      };
      this.reviews.set(permissionId, finish);
      signal.addEventListener("abort", stop, { once: true });
      try {
        this.store.turns.ask(turnId, p);
      } catch {
        finish(false);
      }
    });
  }
  private authorized = new Map<string, SessionPeer>();
  constructor(
    private store: Store,
    private now: () => number,
    private live: (peer: SessionPeer) => boolean,
  ) {
    store.history.transaction(() => {
      const db = store.bots.db;
      for (const row of db
        .prepare(
          "SELECT turnId,permissionId FROM turnPermissions WHERE origin='mcp' AND resolution IS NULL",
        )
        .all())
        store.turns.revokeMcp(String(row.turnId), String(row.permissionId));
      for (const row of db
        .prepare("SELECT turnId,requestId,state FROM mcpCalls WHERE state IN ('sent','pending')")
        .all())
        this.status(
          String(row.turnId),
          String(row.requestId),
          row.state === "sent" ? "uncertain" : "denied",
        );
    });
    store.history.validateInvocations = () => this.revalidate();
  }
  private status(
    turnId: string,
    id: string,
    state: CallState,
    mcp?: { server: string; remoteTool: string },
  ) {
    const { history, bots, turns } = this.store;
    return history.transaction(() => {
      const row = turns.row(turnId);
      if (!row) return false;
      const { changes } =
        state === "pending"
          ? bots.db
              .prepare(`INSERT OR IGNORE INTO mcpCalls SELECT ?,?,'pending' WHERE
           (SELECT count(*) FROM mcpCalls WHERE turnId=?) < ?`)
              .run(turnId, id, turnId, mcpLimits.calls)
          : bots.db
              .prepare(
                "UPDATE mcpCalls SET state=? WHERE turnId=? AND requestId=? AND state IN ('pending','sent')",
              )
              .run(state, turnId, id);
      if (!changes) return false;
      const toolCallId = "gateway-mcp:" + id;
      // Replace Pi's placeholder entirely. Later transitions, including recovery,
      // carry forward only the identity captured at admission.
      if (state !== "pending") {
        const prior = bots.db
          .prepare("SELECT data FROM turnTools WHERE turnId=? AND toolCallId=?")
          .get(turnId, toolCallId);
        mcp = prior && JSON.parse(String(prior.data)).mcp;
      }
      const title =
        state === "uncertain"
          ? "MCP outcome unknown"
          : state === "denied"
            ? "MCP request declined or expired"
            : "MCP";
      const tool = {
        toolCallId,
        title,
        kind: "other",
        status:
          state === "pending" || state === "completed"
            ? state
            : state === "sent"
              ? "in_progress"
              : "failed",
      } as const;
      bots.db
        .prepare(`INSERT INTO turnTools VALUES(?,?,?,(SELECT count(*) FROM turnMessages WHERE turnId=?))
       ON CONFLICT(turnId,toolCallId) DO UPDATE SET data=excluded.data`)
        .run(turnId, toolCallId, JSON.stringify({ ...tool, mcp }), turnId);
      if (state !== "pending" && !row.finishedAt) turns.onProgress?.(row, { kind: "tool", tool });
      history.changed(row.conversationId, turnId);
      return true;
    });
  }
  private revalidate() {
    for (const flight of this.flights) {
      try {
        flight.check();
        if (!flight.permissionId || !flight.expires || flight.expires > this.now()) continue;
      } catch {
        /* Revoked before commit. */
      }
      if (flight.permissionId) this.store.turns.revokeMcp(flight.turnId, flight.permissionId);
      this.status(flight.turnId, flight.id, flight.sent ? "uncertain" : "denied");
      this.store.history.afterCommit(() => flight.abort.abort());
    }
  }
  close() {
    this.authorized.clear();
    this.store.history.transaction(() => this.revalidate());
    this.store.history.validateInvocations = undefined;
  }
  authorize(turnId: string, peer: SessionPeer) {
    if (peer.mcp) this.authorized.set(turnId, peer);
  }
  prune() {
    for (const [id, peer] of this.authorized) {
      if (!this.live(peer) || this.store.turns.row(id)?.finishedAt) this.authorized.delete(id);
    }
    if (this.flights.size) this.store.history.transaction(() => this.revalidate());
  }
  private target(peer: SessionPeer, { params: { owner, session, catalogId, handle } }: Call) {
    const row = this.store.turns.row(owner.turnId);
    if (
      !this.live(peer) ||
      this.authorized.get(owner.turnId) !== peer ||
      !row ||
      !sameOwner(row, owner) ||
      !row.readySequence ||
      !row.sessionRef ||
      row.finishedAt ||
      row.recoverBy ||
      row.deadline <= this.now() ||
      !["running", "awaiting_permission"].includes(row.state)
    )
      throw Error();
    const chat = this.store.history.control(row.conversationId, row.requestId);
    if (chat.daemonId !== row.daemonId || chat.environmentRevision !== row.environmentRevision)
      throw Error();
    const target = this.store.bots.db
      .prepare(`SELECT s.serverId,s.name AS server,t.definition,s.configVersion,c.revision,s.catalogRevision,a.level
     FROM mcpIssued i JOIN agentSessions b ON b.id=i.sessionRef
     JOIN mcpConnections c ON c.connectionId=i.connectionId
     JOIN mcpTools t ON t.toolId=i.toolId AND t.serverId=c.serverId
     JOIN mcpServers s ON s.serverId=t.serverId
     JOIN mcpAccess a ON a.connectionId=c.connectionId AND a.toolId=t.toolId
     WHERE i.handle=? AND i.catalogId=? AND c.agentId=? AND b.id=? AND b.retiredAt IS NULL
       AND b.bindingId=? AND b.sessionId=? AND b.conversationId=?`)
      .get(
        handle,
        catalogId,
        chat.agentId,
        row.sessionRef,
        session.bindingId,
        session.sessionId,
        row.conversationId,
      ) as Target | undefined;
    if (!target) throw Error();
    return { ...target, deadline: row.deadline };
  }
  async call(peer: SessionPeer, input: Call, external: AbortSignal): Promise<McpResult> {
    let flight: Flight | undefined;
    let result: McpResult = denied;
    try {
      const request = structuredClone(input),
        { owner, arguments: args } = request.params;
      const target = this.target(peer, request);
      const tool = JSON.parse(target.definition) as McpTool;
      const settings = this.store.mcp.settings(target.serverId);
      const safe = [target.server, tool.name].every(
        (value) => !unsafeReview.test(value) && !containsSecret(settings, value),
      );
      const identity = safe ? { server: target.server, remoteTool: tool.name } : undefined;
      if (!this.status(owner.turnId, request.id, "pending", identity)) return denied;
      const abort = new AbortController(),
        signal = AbortSignal.any([external, abort.signal]);
      const check = () => {
        signal.throwIfAborted();
        if (JSON.stringify(this.target(peer, request)) !== JSON.stringify(target)) throw Error();
      };
      flight = { turnId: owner.turnId, id: request.id, check, abort };
      this.flights.add(flight);
      if (
        containsSecret(settings, args) ||
        !(await validateTools([tool], AbortSignal.any([signal, AbortSignal.timeout(2000)]), args))
      )
        return denied;
      check();
      if (
        target.level === "ask" &&
        (!safe || !(await this.review(flight, target, tool, args, signal)))
      )
        return denied;
      check();
      const remote = AbortSignal.any([
        signal,
        AbortSignal.timeout(Math.max(1, Math.min(15000, target.deadline - this.now()))),
      ]);
      result = await invoke(settings, tool.name, args, remote, () => {
        check();
        this.status(owner.turnId, request.id, "sent");
        check();
        flight!.sent = true;
      });
      return result;
    } catch {
      return denied;
    } finally {
      if (flight) {
        this.flights.delete(flight);
        if (!flight.abort.signal.aborted)
          this.status(
            flight.turnId,
            flight.id,
            result.kind === "result"
              ? "completed"
              : result.kind === "failure"
                ? result.reason
                : "failed",
          );
      }
    }
  }
}
