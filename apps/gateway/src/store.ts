import { createHash, randomBytes, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type { Credentials, Failure } from "@agent-gateway/protocol";
import { join, dirname } from "node:path";
import { Reviews } from "./telegram/reviews";
import { Outbox } from "./telegram/delivery";
import { Routes } from "./telegram/routes";
import { Bots } from "./telegram/bots";
import { migrateTelegram } from "./telegram/migration";
import { telegramSchema } from "./telegram/schema";
import { Providers, migrateProviders } from "./providers";
import { McpStore, migrateMcp } from "./mcp/store";
import { Turns } from "./turns";
import { History } from "./history";

export class GatewayError extends Error {
  constructor(readonly category: Failure) {
    super(category);
  }
}

function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

export type Identity = { daemonId: string; generation: number };
export type RecordInfo = { daemonId: string; name: string; firstRegistration: number | null };

export class Store {
  private db: DatabaseSync;
  readonly reviews: Reviews;
  readonly outbox: Outbox;
  readonly routes: Routes;
  readonly bots: Bots;
  readonly history: History;
  readonly turns: Turns;
  readonly providers: Providers;
  readonly mcp: McpStore;
  onInvalidate?: (id: string, reason: "credentials" | "deleted") => void;

  constructor(
    path: string,
    private now = Date.now,
  ) {
    this.db = new DatabaseSync(path);
    this.history = new History(
      this.db,
      now,
      path === ":memory:" ? null : join(dirname(path), "providers.key"),
    );
    this.providers = this.history.providers;
    this.mcp = new McpStore(
      this.db,
      this.history,
      now,
      path === ":memory:" ? null : join(dirname(path), "mcp.key"),
    );
    this.history.onDeleteAgent = (id) => this.mcp.retire(id);
    this.bots = new Bots(this.db, this.history, now, join(dirname(path), "telegram.key"));
    this.turns = new Turns(this.db, this.history, now);
    this.routes = new Routes(this.bots, this.turns);
    this.outbox = new Outbox(this.routes);
    this.turns.onProgress = (row, event) => this.outbox.progress.accept(row, event);
    this.reviews = new Reviews(this.outbox);
    this.history.beforeCommit = (id, turnId) => {
      this.reviews.capture(id, turnId);
      if (turnId) this.outbox.capture(id, turnId);
    };
    try {
      this.db.exec(`
      PRAGMA busy_timeout = 5000;
      BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS daemons (
        daemonId TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        firstRegistration INTEGER,
        generation INTEGER NOT NULL DEFAULT 0,
        keyDigest TEXT,
        tokenDigest TEXT UNIQUE,
        expires INTEGER
      ) STRICT;
      CREATE TABLE IF NOT EXISTS agents (
        agentId TEXT PRIMARY KEY, name TEXT NOT NULL,
        daemonId TEXT NOT NULL, runtimeId TEXT NOT NULL, workspace TEXT NOT NULL,
        environmentRevision INTEGER NOT NULL DEFAULT 1,
        unavailableReason TEXT, deletedAt TEXT,
        createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS agent_binding ON agents(daemonId, runtimeId);
      CREATE TABLE IF NOT EXISTS conversations (
        conversationId TEXT PRIMARY KEY, agentId TEXT NOT NULL REFERENCES agents(agentId),
        source TEXT NOT NULL, title TEXT, createdAt TEXT NOT NULL, lastActivityAt TEXT NOT NULL,
        archivedAt TEXT, readOnlyReason TEXT,
        daemonId TEXT NOT NULL, daemonName TEXT NOT NULL, runtimeId TEXT NOT NULL,
        workspace TEXT NOT NULL, environmentRevision INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS conversation_agent ON conversations(agentId);
      CREATE INDEX IF NOT EXISTS conversation_activity
        ON conversations((archivedAt IS NOT NULL), lastActivityAt DESC, conversationId);
      CREATE TABLE IF NOT EXISTS messages (
        messageId TEXT PRIMARY KEY,
        conversationId TEXT NOT NULL REFERENCES conversations(conversationId),
        sequence INTEGER NOT NULL, role TEXT NOT NULL CHECK(role IN ('user','assistant')),
        text TEXT NOT NULL, simulated INTEGER NOT NULL, createdAt TEXT NOT NULL,
        UNIQUE(conversationId, sequence)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS agentSessions (
        id TEXT PRIMARY KEY, conversationId TEXT NOT NULL REFERENCES conversations,
        daemonId TEXT NOT NULL, environmentRevision INTEGER NOT NULL,
        bindingId TEXT NOT NULL, sessionId TEXT NOT NULL, createdAt TEXT NOT NULL, retiredAt TEXT
      ) STRICT;
      CREATE UNIQUE INDEX IF NOT EXISTS current_session ON agentSessions(conversationId) WHERE retiredAt IS NULL;
      CREATE TABLE IF NOT EXISTS turns (
        turnId TEXT PRIMARY KEY, conversationId TEXT NOT NULL REFERENCES conversations,
        requestId TEXT NOT NULL, userMessageId TEXT NOT NULL UNIQUE REFERENCES messages,
        sessionRef TEXT REFERENCES agentSessions, daemonId TEXT NOT NULL, generation INTEGER NOT NULL,
        instanceId TEXT NOT NULL, environmentRevision INTEGER NOT NULL, state TEXT NOT NULL,
        sequence INTEGER NOT NULL DEFAULT 0, readySequence INTEGER,
        deadline INTEGER NOT NULL, recoverBy INTEGER, choiceBy INTEGER,
        lostBinding TEXT, confirmed INTEGER NOT NULL DEFAULT 0, freshContext INTEGER NOT NULL DEFAULT 0,
        createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, finishedAt TEXT,
        stopReason TEXT, failure TEXT, UNIQUE(conversationId,requestId)
      ) STRICT;
      CREATE UNIQUE INDEX IF NOT EXISTS outstanding_turn ON turns(conversationId) WHERE finishedAt IS NULL;
      CREATE TABLE IF NOT EXISTS queuedMessages (
        position INTEGER PRIMARY KEY, conversationId TEXT NOT NULL REFERENCES conversations,
        requestId TEXT NOT NULL, text TEXT NOT NULL, UNIQUE(conversationId,requestId)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS turnMessages (
        messageId TEXT PRIMARY KEY REFERENCES messages, turnId TEXT NOT NULL REFERENCES turns,
        part TEXT NOT NULL, UNIQUE(turnId,part)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS turnTools (
        turnId TEXT NOT NULL REFERENCES turns, toolCallId TEXT NOT NULL, data TEXT NOT NULL,
        position INTEGER NOT NULL, PRIMARY KEY(turnId,toolCallId)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS turnPermissions (
        permissionId TEXT PRIMARY KEY, turnId TEXT NOT NULL REFERENCES turns,
        data TEXT NOT NULL, expiresAt INTEGER NOT NULL, resolution TEXT
      ) STRICT;
      CREATE INDEX IF NOT EXISTS turn_permissions ON turnPermissions(turnId);
      CREATE TABLE IF NOT EXISTS conversationCursors (
        conversationId TEXT PRIMARY KEY REFERENCES conversations, cursor INTEGER NOT NULL
      ) STRICT;
      ${telegramSchema}
    `);
      migrateProviders(this.db);
      migrateMcp(this.db);
      migrateTelegram(this.db);
      this.bots.reconcileRotations();
      this.bots.requests.expire();
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  close() {
    this.db.close();
  }

  private token() {
    return {
      token: "st_" + randomBytes(32).toString("base64url"),
      expires: this.now() + 15 * 60_000,
    };
  }

  create(name: string) {
    const daemonId = randomUUID();
    const { token, expires } = this.token();
    this.db
      .prepare("INSERT INTO daemons (daemonId, name, tokenDigest, expires) VALUES (?, ?, ?, ?)")
      .run(daemonId, name, digest(token), expires);
    return { daemonId, token, expires };
  }

  // Created only by the worktree admin adapter. A name is never an identity.
  defaultDaemon() {
    this.db.exec(`CREATE TABLE IF NOT EXISTS developmentDaemon (
       slot INTEGER PRIMARY KEY CHECK(slot=1),
       daemonId TEXT NOT NULL REFERENCES daemons(daemonId) ON DELETE CASCADE
    ) STRICT`);
    const row = this.db.prepare("SELECT daemonId FROM developmentDaemon").get();
    return row ? String(row.daemonId) : null;
  }

  provisionDefault(): { daemonId: string; token?: string } {
    return this.history.transaction(() => {
      const previous = this.defaultDaemon();
      if (previous) return { daemonId: previous };
      const { daemonId, token } = this.create("Local");
      this.db.prepare("INSERT INTO developmentDaemon VALUES(1,?)").run(daemonId);
      return { daemonId, token };
    });
  }

  records() {
    return this.db
      .prepare("SELECT daemonId, name, firstRegistration FROM daemons ORDER BY rowid")
      .all() as RecordInfo[];
  }

  record(id: string) {
    const row = this.db
      .prepare("SELECT daemonId, name, firstRegistration FROM daemons WHERE daemonId = ?")
      .get(id);
    if (!row) throw new GatewayError("identityMismatch");
    return row as RecordInfo;
  }

  issue(id: string) {
    const { token, expires } = this.token();
    const result = this.db
      .prepare("UPDATE daemons SET tokenDigest = ?, expires = ? WHERE daemonId = ?")
      .run(digest(token), expires, id);
    if (!result.changes) throw new GatewayError("identityMismatch");
    return token;
  }

  redeem(token: string, expectedDaemonId?: string): Credentials {
    const key = "dk_" + randomBytes(32).toString("base64url");
    let daemonId: string;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const row = this.db
        .prepare("SELECT daemonId FROM daemons WHERE tokenDigest = ? AND expires > ?")
        .get(digest(token), this.now());
      if (!row) throw new GatewayError("invalidToken");
      daemonId = String(row.daemonId);
      if (expectedDaemonId !== undefined && expectedDaemonId !== daemonId)
        throw new GatewayError("identityMismatch");
      this.db
        .prepare(`UPDATE daemons SET generation = generation + 1,
        keyDigest = ?, tokenDigest = NULL, expires = NULL WHERE daemonId = ?`)
        .run(digest(key), daemonId);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    this.onInvalidate?.(daemonId, "credentials");
    return { daemonId, key };
  }

  authenticate({ daemonId, key }: Credentials): Identity {
    const row = this.db
      .prepare("SELECT generation FROM daemons WHERE daemonId = ? AND keyDigest = ?")
      .get(daemonId, digest(key));
    if (!row) throw new GatewayError("rejectedKey");
    return { daemonId, generation: Number(row.generation) };
  }

  register({ daemonId, generation }: Identity) {
    const result = this.db
      .prepare(`UPDATE daemons SET firstRegistration = coalesce(firstRegistration, ?)
      WHERE daemonId = ? AND generation = ? AND keyDigest IS NOT NULL`)
      .run(this.now(), daemonId, generation);
    if (!result.changes) throw new GatewayError("rejectedKey");
  }

  revoke(id: string) {
    const result = this.db
      .prepare(`UPDATE daemons SET generation = generation + 1,
      keyDigest = NULL, tokenDigest = NULL, expires = NULL WHERE daemonId = ?`)
      .run(id);
    if (!result.changes) throw new GatewayError("identityMismatch");
    this.onInvalidate?.(id, "credentials");
  }

  delete(id: string) {
    this.history.transaction(() => {
      const result = this.db.prepare("DELETE FROM daemons WHERE daemonId = ?").run(id);
      if (!result.changes) throw new GatewayError("identityMismatch");
      for (const agent of this.history.bindings(id))
        this.history.invalidate(agent.agentId, "daemon_deleted");
    });
    this.onInvalidate?.(id, "deleted");
  }
}
