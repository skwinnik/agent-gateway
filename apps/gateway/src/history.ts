import { posix } from "node:path";
import { instructions, piId } from "@agent-gateway/protocol";
import { modelSelection, type ModelSelection } from "./provider-contract";
import { Providers } from "./providers";
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
  historyFailures,
  changedBinding,
  type Agent,
  type AgentInput,
  type AgentEdit,
  type Binding,
  type Filters,
  type Message,
  type Summary,
} from "./resources";

type Loss = NonNullable<Agent["unavailableReason"]>;
type Lock = Loss | "environment_changed" | "agent_deleted";
export class HistoryError extends Error {
  constructor(
    readonly code: keyof typeof historyFailures,
    readonly conflict?: import("./telegram/policy").AssignmentConflict,
  ) {
    super(historyFailures[code][1]);
  }
}

const environment = `c.readOnlyReason IS NULL AND a.deletedAt IS NULL
  AND a.unavailableReason IS NULL AND c.environmentRevision = a.environmentRevision`;

const writable = `c.source='web' AND ${environment}`;
type SummaryRow = Omit<Summary, "canSend"> & { canSend: number };
type DetailRow = SummaryRow &
  Binding & {
    daemonName: string;
    environmentRevision: number;
    readOnlyReason: Lock | null;
    agentDeleted: number;
    agentAvailable: number;
    createdAt: string;
  };

const summaryQuery = `SELECT c.conversationId,c.agentId,a.name AS agentName,c.source,c.title,
  c.archivedAt,c.lastActivityAt,
  CASE WHEN c.readOnlyReason IS NULL AND c.source!='telegram' THEN 'active' ELSE 'read-only' END AS status,
  (${writable}) AS canSend,
  (SELECT substr(text,1,160) FROM messages WHERE conversationId=c.conversationId
    ORDER BY sequence DESC LIMIT 1) AS preview`;
const joinAgents = " FROM conversations c JOIN agents a ON a.agentId=c.agentId ";

const agentQuery = `SELECT a.agentId, a.name, a.daemonId, a.runtimeId, a.workspace,
  a.modelSelection, a.instructions, a.environmentRevision, a.createdAt, a.updatedAt, a.unavailableReason,
  (SELECT count(*) FROM conversations c WHERE c.agentId = a.agentId) AS chatCount,
  (SELECT count(*) FROM conversations c WHERE c.agentId = a.agentId AND ${writable}) AS writableChatCount
  FROM agents a WHERE a.deletedAt IS NULL`;

function agentView(row: Record<string, unknown>): Agent {
  const { instructions: text, modelSelection: selection, ...rest } = row;
  return {
    ...rest,
    ...(typeof text === "string" && { instructions: instructions.parse(JSON.parse(text)) }),
    ...(typeof selection === "string" && {
      modelSelection: modelSelection.parse(JSON.parse(selection)),
    }),
    available: row.unavailableReason === null,
  } as Agent;
}

function managed(root: string | undefined, id: string) {
  if (!root || !posix.isAbsolute(root)) throw new HistoryError("invalid_request");
  return posix.join(root, id);
}

export class History {
  readonly providers: Providers;
  constructor(
    private db: DatabaseSync,
    private now: () => number,
    providerPath: string | null,
  ) {
    this.providers = new Providers(db, this, providerPath);
  }

  private notices = new Map<string, string | undefined>();
  beforeCommit?: (id: string, turnId?: string) => void;
  onChange?: (id: string, turnId?: string) => void;
  onLock?: (id: string) => void;
  onCancel?: (turnId: string) => void;
  private cancellations = new Set<string>();
  cancelAfterCommit(turnId: string) {
    this.cancellations.add(turnId);
  }
  cursor(id: string) {
    return Number(
      this.db.prepare("SELECT cursor FROM conversationCursors WHERE conversationId=?").get(id)
        ?.cursor ?? 0,
    );
  }
  changed(id: string, turnId?: string) {
    // Coalesce metadata and execution changes in the same transaction.
    if (!this.notices.has(id))
      this.db
        .prepare(`INSERT INTO conversationCursors VALUES(?,1)
      ON CONFLICT(conversationId) DO UPDATE SET cursor=cursor+1`)
        .run(id);
    this.notices.set(id, turnId);
  }
  private committed: (() => void)[] = [];
  afterCommit(action: () => void) {
    if (this.db.isTransaction) this.committed.push(action);
    else action();
  }
  transaction<T>(write: () => T): T {
    // Synchronous nested operations share the update receipt's transaction.
    if (this.db.isTransaction) return write();
    this.committed = [];
    this.db.exec("BEGIN IMMEDIATE");
    let result: T;
    this.notices.clear();
    this.cancellations.clear();
    try {
      result = write();
      for (const [id, turnId] of this.notices) this.beforeCommit?.(id, turnId);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    const actions = this.committed,
      notices = [...this.notices],
      cancel = [...this.cancellations];
    for (const turn of cancel) this.onCancel?.(turn);
    for (const [id, turn] of notices) this.onChange?.(id, turn);
    for (const action of actions) action();
    return result;
  }

  private timestamp() {
    return new Date(this.now()).toISOString();
  }

  agents() {
    return this.db
      .prepare(agentQuery + " ORDER BY a.rowid")
      .all()
      .map(agentView);
  }

  bindings(daemonId: string) {
    return this.db
      .prepare(`SELECT agentId, runtimeId, environmentRevision, unavailableReason
      FROM agents WHERE daemonId=? AND deletedAt IS NULL`)
      .all(daemonId) as Pick<
      Agent,
      "agentId" | "runtimeId" | "environmentRevision" | "unavailableReason"
    >[];
  }

  agent(id: string) {
    const row = this.db.prepare(agentQuery + " AND a.agentId = ?").get(id);
    if (!row) throw new HistoryError("agent_not_found");
    return agentView(row);
  }

  private selection(runtimeId: string, selection?: ModelSelection) {
    if (runtimeId !== piId && !selection) return null;
    if (runtimeId !== piId || !selection) throw new HistoryError("invalid_request");
    try {
      this.providers.validate(selection);
    } catch (error) {
      if (error instanceof HistoryError) throw new HistoryError("invalid_request");
      throw error;
    }
    return JSON.stringify(selection);
  }

  createAgent(input: AgentInput, root?: string) {
    return this.transaction(() => {
      const id = randomUUID();
      const now = this.timestamp();
      this.db
        .prepare(`INSERT INTO agents (agentId,name,daemonId,runtimeId,workspace,createdAt,updatedAt,modelSelection,instructions)
        VALUES (?,?,?,?,?,?,?,?,?)`)
        .run(
          id,
          input.name,
          input.daemonId,
          input.runtimeId,
          "workspace" in input ? input.workspace : managed(root, id),
          now,
          now,
          this.selection(
            input.runtimeId,
            "modelSelection" in input ? input.modelSelection : undefined,
          ),
          input.instructions ? JSON.stringify(input.instructions) : null,
        );
      return this.agent(id);
    });
  }

  private lock(id: string, reason: Lock) {
    for (const chat of this.db
      .prepare(
        "SELECT conversationId FROM conversations WHERE agentId=? AND readOnlyReason IS NULL",
      )
      .all(id)) {
      const key = String(chat.conversationId);
      this.onLock?.(key);
      this.changed(key);
    }
    this.db
      .prepare(
        "UPDATE conversations SET readOnlyReason = ? WHERE agentId = ? AND readOnlyReason IS NULL",
      )
      .run(reason, id);
  }

  editAgent(expected: Agent, edit: AgentEdit, root?: string) {
    return this.transaction(() => {
      const a = this.agent(expected.agentId);
      if (
        a.environmentRevision !== expected.environmentRevision ||
        a.name !== expected.name ||
        a.unavailableReason !== expected.unavailableReason ||
        JSON.stringify(a.instructions) !== JSON.stringify(expected.instructions) ||
        JSON.stringify(a.modelSelection) !== JSON.stringify(expected.modelSelection) ||
        a.updatedAt !== expected.updatedAt
      )
        throw new HistoryError("agent_changed");
      const binding = "daemonId" in edit ? edit : a;
      const move = "daemonId" in edit && (!a.available || changedBinding(a, edit));
      const selection = this.selection(
        binding.runtimeId,
        "modelSelection" in edit
          ? edit.modelSelection
          : "daemonId" in edit
            ? undefined
            : a.modelSelection,
      );
      const next = edit.instructions === undefined ? a.instructions : edit.instructions;
      const path =
        "workspace" in binding ? binding.workspace : move ? managed(root, a.agentId) : a.workspace;
      if (move) this.lock(a.agentId, "environment_changed");
      this.db
        .prepare(`UPDATE agents SET name=?, daemonId=?, runtimeId=?, workspace=?,modelSelection=?,instructions=?,
        environmentRevision=?, unavailableReason=?, updatedAt=? WHERE agentId=?`)
        .run(
          edit.name ?? a.name,
          binding.daemonId,
          binding.runtimeId,
          path,
          selection,
          next ? JSON.stringify(next) : null,
          a.environmentRevision + Number(move),
          move ? null : a.unavailableReason,
          this.timestamp(),
          a.agentId,
        );
      for (const row of this.db
        .prepare("SELECT conversationId FROM conversations WHERE agentId=?")
        .all(a.agentId))
        this.changed(String(row.conversationId));
      return this.agent(a.agentId);
    });
  }

  deleteAgent(id: string) {
    this.transaction(() => {
      this.agent(id);
      this.lock(id, "agent_deleted");
      const now = this.timestamp();
      this.db
        .prepare("UPDATE agents SET deletedAt=?, updatedAt=? WHERE agentId=?")
        .run(now, now, id);
    });
  }

  // A list can only establish absence for bindings that still match its dispatch snapshot.
  reconcile(daemonId: string, missing: ReturnType<History["bindings"]>) {
    if (!missing.length) return;
    this.transaction(() => {
      const current = new Map(this.bindings(daemonId).map((a) => [a.agentId, a]));
      for (const prior of missing) {
        const agent = current.get(prior.agentId);
        if (
          agent &&
          !agent.unavailableReason &&
          agent.environmentRevision === prior.environmentRevision
        )
          this.invalidate(agent.agentId, "runtime_deleted");
      }
    });
  }

  // Called in the transaction recording the loss of the host or runtime.
  invalidate(id: string, reason: Loss) {
    this.db
      .prepare(
        `UPDATE agents SET unavailableReason=?, updatedAt=? WHERE agentId=? AND deletedAt IS NULL`,
      )
      .run(reason, this.timestamp(), id);
    this.lock(id, reason);
  }

  createConversation(agentId: string, source: "web" | "telegram" = "web") {
    return this.transaction(() => {
      const a = this.agent(agentId);
      if (!a.available) throw new HistoryError("agent_unavailable");
      const id = randomUUID();
      const now = this.timestamp();
      const inserted = this.db
        .prepare(`INSERT INTO conversations
        (conversationId,agentId,source,createdAt,lastActivityAt,daemonId,daemonName,runtimeId,workspace,environmentRevision,instructions)
        SELECT ?,a.agentId,?,?,?,a.daemonId,d.name,a.runtimeId,a.workspace,a.environmentRevision,a.instructions
        FROM agents a JOIN daemons d ON d.daemonId=a.daemonId WHERE a.agentId=?`)
        .run(id, source, now, now, agentId);
      if (!inserted.changes) throw new HistoryError("agent_unavailable");
      return this.conversation(id);
    });
  }

  instructions(id: string) {
    const row = this.db
      .prepare("SELECT instructions FROM conversations WHERE conversationId=?")
      .get(id);
    if (!row) throw new HistoryError("conversation_not_found");
    return row.instructions ? instructions.parse(JSON.parse(String(row.instructions))) : undefined;
  }

  conversations(filters: Filters = {}) {
    const { archived = false, agentId, status, q } = filters;
    const search = q?.toLowerCase();
    const rows = this.db
      .prepare(
        summaryQuery +
          joinAgents +
          `
      WHERE (c.archivedAt IS NOT NULL)=? AND (? IS NULL OR c.agentId=?)
        AND (? IS NULL OR status=?)
      ORDER BY c.lastActivityAt DESC, c.conversationId`,
      )
      .all(
        Number(archived),
        agentId ?? null,
        agentId ?? null,
        status ?? null,
        status ?? null,
      ) as SummaryRow[];
    return rows
      .filter((row) => !search || (row.title ?? "New chat").toLowerCase().includes(search))
      .map((row) => ({ ...row, canSend: Boolean(row.canSend) }));
  }

  conversation(id: string) {
    const row = this.db
      .prepare(
        summaryQuery +
          `, c.createdAt,c.readOnlyReason,c.daemonId,c.daemonName,
      c.runtimeId,c.workspace,c.environmentRevision,a.deletedAt IS NOT NULL AS agentDeleted,
      (a.deletedAt IS NULL AND a.unavailableReason IS NULL) AS agentAvailable` +
          joinAgents +
          "WHERE c.conversationId=?",
      )
      .get(id) as DetailRow | undefined;
    if (!row) throw new HistoryError("conversation_not_found");
    const {
      daemonId,
      daemonName,
      runtimeId,
      workspace,
      environmentRevision,
      agentDeleted,
      agentAvailable,
      ...summary
    } = row;
    const messages = this.db
      .prepare(`SELECT messageId,role,text,simulated,createdAt FROM messages
      WHERE conversationId=? ORDER BY sequence`)
      .all(id) as (Omit<Message, "simulated"> & { simulated: number })[];
    return {
      ...summary,
      canSend: Boolean(row.canSend),
      agentDeleted: Boolean(agentDeleted),
      agentAvailable: Boolean(agentAvailable),
      snapshot: { daemonId, daemonName, runtimeId, workspace, environmentRevision },
      messageCount: messages.length,
      messages: messages.map((m) => ({ ...m, simulated: Boolean(m.simulated) })),
    };
  }

  updateConversation(id: string, edit: { title?: string; archived?: boolean }) {
    return this.transaction(() => {
      this.db
        .prepare(`UPDATE conversations SET title=coalesce(?,title),
        archivedAt=CASE ? WHEN 1 THEN coalesce(archivedAt,?) WHEN 0 THEN NULL ELSE archivedAt END
        WHERE conversationId=?`)
        .run(
          edit.title ?? null,
          edit.archived === undefined ? null : Number(edit.archived),
          this.timestamp(),
          id,
        );
      const chat = this.conversation(id);
      this.changed(id);
      return chat;
    });
  }

  telegramAccess?: (id: string, requestId?: string) => boolean;
  writable(id: string) {
    return this.control(id, undefined, true);
  }
  control(id: string, requestId?: string, webOnly = false) {
    const chat = this.db
      .prepare(`SELECT c.source,c.agentId, (${environment}) AS canSend, c.daemonId,c.environmentRevision,c.runtimeId,c.workspace
      ${joinAgents} WHERE c.conversationId=?`)
      .get(id);
    if (!chat) throw new HistoryError("conversation_not_found");
    if (
      chat.source !== "web" &&
      (webOnly || chat.source !== "telegram" || !this.telegramAccess?.(id, requestId))
    )
      throw new HistoryError("source_read_only");
    if (!chat.canSend) throw new HistoryError("conversation_read_only");
    return chat as Binding & { agentId: string; environmentRevision: number };
  }

  append(id: string, role: Message["role"], text: string, simulated = false): Message {
    const message = { messageId: randomUUID(), role, text, simulated, createdAt: this.timestamp() };
    this.db
      .prepare(`INSERT INTO messages(messageId,conversationId,sequence,role,text,simulated,createdAt)
      SELECT ?,?,coalesce(max(sequence),0)+1,?,?,?,? FROM messages WHERE conversationId=?`)
      .run(message.messageId, id, role, text, Number(simulated), message.createdAt, id);
    const title =
      role === "user"
        ? Array.from(text.replace(/[\s\p{Cc}]+/gu, " ").trim())
            .slice(0, 64)
            .join("")
        : null;
    this.db
      .prepare(
        "UPDATE conversations SET title=coalesce(title,?),lastActivityAt=? WHERE conversationId=?",
      )
      .run(title, message.createdAt, id);
    return message;
  }

  send(id: string, text: string, respond: (text: string) => string) {
    return this.transaction(() => {
      this.writable(id);
      const messages: [Message, Message] = [
        this.append(id, "user", text),
        this.append(id, "assistant", respond(text), true),
      ];
      this.changed(id);
      return { messages };
    });
  }
}
