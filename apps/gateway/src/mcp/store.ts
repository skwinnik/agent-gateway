import { randomUUID } from "node:crypto";
import { connect, replace, type Connect, type Replace, type Connection } from "./contract";
import { isDeepStrictEqual } from "node:util";
import { discover } from "./http";
import type { Catalog, McpTool } from "./contract";
import type { DatabaseSync } from "node:sqlite";
import { HistoryError, type History } from "../history";
import { Vault } from "../vault";
import { newServer, editServer, type McpServer, type NewServer, type EditServer } from "./contract";

export function migrateMcp(db: DatabaseSync) {
  if (!db.prepare("SELECT 1 FROM pragma_table_info('turnPermissions') WHERE name='origin'").get())
    db.exec("ALTER TABLE turnPermissions ADD COLUMN origin TEXT NOT NULL DEFAULT 'runtime'");
  db.exec(`CREATE TRIGGER IF NOT EXISTS clear_mcp_review AFTER UPDATE OF resolution ON turnPermissions
    WHEN NEW.origin='mcp' AND NEW.resolution IS NOT NULL
    BEGIN UPDATE turnPermissions SET data='{}' WHERE permissionId=NEW.permissionId; END;`);
  db.exec(`CREATE TABLE IF NOT EXISTS mcpServers (
    serverId TEXT PRIMARY KEY, name TEXT NOT NULL, url TEXT NOT NULL, auth TEXT NOT NULL,
    token TEXT, headers TEXT NOT NULL, configVersion TEXT NOT NULL, revision TEXT NOT NULL,
    catalogRevision TEXT NOT NULL, freshness TEXT NOT NULL DEFAULT 'unloaded', lastCheck TEXT
  ) STRICT;
  CREATE TABLE IF NOT EXISTS mcpTools (
    toolId TEXT PRIMARY KEY, serverId TEXT NOT NULL REFERENCES mcpServers ON DELETE CASCADE,
    name TEXT NOT NULL, definition TEXT NOT NULL, prefix TEXT NOT NULL, UNIQUE(serverId,name)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS mcpConnections (
    connectionId TEXT PRIMARY KEY, agentId TEXT NOT NULL REFERENCES agents ON DELETE CASCADE,
    serverId TEXT NOT NULL REFERENCES mcpServers ON DELETE CASCADE, revision TEXT NOT NULL,
    UNIQUE(agentId,serverId)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS mcp_by_server ON mcpConnections(serverId);
  CREATE TABLE IF NOT EXISTS mcpAccess (
    connectionId TEXT NOT NULL REFERENCES mcpConnections ON DELETE CASCADE,
    toolId TEXT NOT NULL REFERENCES mcpTools ON DELETE CASCADE,
    level TEXT NOT NULL CHECK(level IN ('ask','allow')), PRIMARY KEY(connectionId,toolId)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS mcpIssued (
    handle TEXT PRIMARY KEY, catalogId TEXT NOT NULL, sessionRef TEXT NOT NULL REFERENCES agentSessions ON DELETE CASCADE,
    connectionId TEXT NOT NULL REFERENCES mcpConnections ON DELETE CASCADE,
    toolId TEXT NOT NULL REFERENCES mcpTools ON DELETE CASCADE
  ) STRICT;
  CREATE INDEX IF NOT EXISTS issued_by_session ON mcpIssued(sessionRef);`);
  db.exec(`CREATE TABLE IF NOT EXISTS mcpCalls (
    turnId TEXT NOT NULL REFERENCES turns ON DELETE CASCADE, requestId TEXT NOT NULL, state TEXT NOT NULL, PRIMARY KEY(turnId,requestId)
  ) STRICT;`);
}

type Stored = Pick<
  McpServer,
  "serverId" | "name" | "url" | "auth" | "revision" | "catalogRevision" | "freshness"
> & {
  configVersion: string;
  token: string | null;
  headers: string;
  lastCheck: string | null;
};
type Header = { name: string; secret: string };
function binding(id: string, url: string, field: string) {
  return JSON.stringify([id, url, field.toLowerCase()]);
}
function current(actual: string, expected: string) {
  if (actual !== expected) throw new HistoryError("mcp_conflict");
}

export class McpStore {
  private vault: Vault;
  constructor(
    private db: DatabaseSync,
    private history: History,
    private now: () => number,
    path: string | null,
  ) {
    this.vault = new Vault(path, "mcp_key_unavailable");
  }
  private read(id: string, revision?: string) {
    const row = this.db.prepare("SELECT * FROM mcpServers WHERE serverId=?").get(id) as
      | Stored
      | undefined;
    if (!row) throw new HistoryError("mcp_server_not_found");
    if (revision !== undefined) current(row.revision, revision);
    return row;
  }
  get(id: string): McpServer {
    const { token, headers, lastCheck, configVersion: _, ...info } = this.read(id);
    return {
      ...info,
      hasToken: token !== null,
      headers: (JSON.parse(headers) as Header[]).map((h) => ({ name: h.name, hasValue: true })),
      lastCheck: lastCheck && JSON.parse(lastCheck),
      toolCount: Number(
        this.db.prepare("SELECT count(*) AS n FROM mcpTools WHERE serverId=?").get(id)!.n,
      ),
      agents: this.db
        .prepare(
          "SELECT agentId,name FROM mcpConnections JOIN agents USING(agentId) WHERE serverId=? ORDER BY mcpConnections.rowid",
        )
        .all(id) as McpServer["agents"],
    };
  }
  list() {
    return this.db
      .prepare("SELECT serverId FROM mcpServers ORDER BY rowid")
      .all()
      .map((row) => this.get(String(row.serverId)));
  }
  settings(id: string): NewServer {
    const { name, url, auth, token, headers } = this.read(id);
    const open = (cipher: string, field: string) =>
      this.vault.open(cipher, binding(id, url, field));
    return {
      name,
      url,
      auth,
      ...(token !== null && { token: open(token, ":token") }),
      headers: (JSON.parse(headers) as Header[]).map((h) => ({
        name: h.name,
        value: open(h.secret, h.name),
      })),
    };
  }
  private seal(id: string, input: NewServer) {
    const create = !this.db
      .prepare("SELECT 1 FROM mcpServers WHERE token IS NOT NULL OR headers!='[]' LIMIT 1")
      .get();
    const seal = (value: string, field: string) =>
      this.vault.seal(value, binding(id, input.url, field), create);
    return {
      token: input.token ? seal(input.token, ":token") : null,
      headers: JSON.stringify(
        (input.headers ?? []).map((h) => ({ name: h.name, secret: seal(h.value, h.name) })),
      ),
    };
  }
  create(input: NewServer) {
    return this.history.transaction(() => {
      if (!newServer.safeParse(input).success) throw new HistoryError("invalid_request");
      const id = randomUUID(),
        { token, headers } = this.seal(id, input);
      this.db
        .prepare(
          "INSERT INTO mcpServers(serverId,name,url,auth,token,headers,configVersion,revision,catalogRevision) VALUES(?,?,?,?,?,?,?,?,?)",
        )
        .run(
          id,
          input.name,
          input.url,
          input.auth,
          token,
          headers,
          randomUUID(),
          randomUUID(),
          randomUUID(),
        );
      return this.get(id);
    });
  }
  edit(id: string, input: EditServer) {
    return this.history.transaction(() => {
      if (!editServer.safeParse(input).success) throw new HistoryError("invalid_request");
      const row = this.read(id, input.revision);
      const name = input.name ?? row.name,
        url = input.url ?? row.url,
        auth = input.auth ?? row.auth;
      const retarget = url !== row.url,
        mode = auth !== row.auth;
      if (!retarget && !mode && input.token === undefined && input.headers === undefined) {
        this.db
          .prepare("UPDATE mcpServers SET name=?,revision=? WHERE serverId=?")
          .run(name, randomUUID(), id);
        return this.get(id);
      }
      const previous = this.settings(id);
      const prior = mode ? [] : (previous.headers ?? []);
      const headers = input.headers ?? prior.map(({ name }) => ({ name, value: undefined }));
      const effective = newServer.safeParse({
        name,
        url,
        auth,
        token: input.token ?? (!retarget && !mode ? previous.token : undefined),
        headers: headers.map((h) => ({
          name: h.name,
          value:
            h.value ??
            (retarget
              ? undefined
              : prior.find((p) => p.name.toLowerCase() === h.name.toLowerCase())?.value),
        })),
      });
      if (!effective.success) throw new HistoryError("invalid_request");
      const sealed = this.seal(id, effective.data);
      if (retarget) this.db.prepare("DELETE FROM mcpTools WHERE serverId=?").run(id);
      this.db
        .prepare(`UPDATE mcpServers SET name=?,url=?,auth=?,token=?,headers=?,revision=?,configVersion=?,
        catalogRevision=?, freshness=?, lastCheck=NULL WHERE serverId=?`)
        .run(
          name,
          url,
          auth,
          sealed.token,
          sealed.headers,
          randomUUID(),
          randomUUID(),
          retarget ? randomUUID() : row.catalogRevision,
          retarget || row.freshness === "unloaded" ? "unloaded" : "stale",
          id,
        );
      return this.get(id);
    });
  }
  catalog(id: string): Catalog {
    const { catalogRevision, freshness } = this.read(id);
    const tools = this.db
      .prepare("SELECT definition FROM mcpTools WHERE serverId=? ORDER BY rowid")
      .all(id)
      .map((row) => JSON.parse(String(row.definition)) as McpTool);
    return { serverId: id, catalogRevision, freshness, tools };
  }
  private publish(id: string, tools: McpTool[]) {
    const next = new Map(tools.map((t) => [t.name, t]));
    for (const row of this.db.prepare("SELECT * FROM mcpTools WHERE serverId=?").all(id)) {
      const name = String(row.name);
      if (isDeepStrictEqual(JSON.parse(String(row.definition)), next.get(name))) next.delete(name);
      else this.db.prepare("DELETE FROM mcpTools WHERE toolId=?").run(row.toolId);
    }
    const add = this.db.prepare("INSERT INTO mcpTools VALUES(?,?,?,?,?)");
    const prefix = this.read(id).name;
    for (const tool of next.values())
      add.run(randomUUID(), id, tool.name, JSON.stringify(tool), prefix);
    this.db
      .prepare("UPDATE mcpServers SET catalogRevision=?, freshness='current' WHERE serverId=?")
      .run(randomUUID(), id);
  }
  async check(id: string, revision: string, refresh = false) {
    this.read(id, revision);
    let tools: McpTool[] | undefined;
    let status: NonNullable<McpServer["lastCheck"]>["status"] = "ok";
    try {
      tools = await discover(this.settings(id));
    } catch (error) {
      const code = error instanceof HistoryError ? error.code : undefined;
      status =
        code === "timeout" || code === "mcp_key_unavailable" || code === "mcp_auth_failed"
          ? code
          : "mcp_unavailable";
    }
    const result = this.history.transaction(() => {
      if (
        !this.db
          .prepare("SELECT 1 FROM mcpServers WHERE serverId=? AND revision=?")
          .get(id, revision)
      )
        throw new HistoryError("mcp_conflict");
      if (refresh) {
        if (tools) this.publish(id, tools);
        else
          this.db
            .prepare(
              "UPDATE mcpServers SET freshness='stale' WHERE serverId=? AND freshness='current'",
            )
            .run(id);
      }
      const lastCheck = {
        at: new Date(this.now()).toISOString(),
        operation: refresh ? "refresh" : "check",
        status,
        toolCount: tools?.length ?? null,
      };
      this.db
        .prepare("UPDATE mcpServers SET lastCheck=?,revision=? WHERE serverId=?")
        .run(JSON.stringify(lastCheck), randomUUID(), id);
      return this.get(id);
    });
    if (status !== "ok") throw new HistoryError(status);
    return result;
  }
  remove(id: string, revision: string) {
    this.history.transaction(() => {
      this.read(id, revision);
      this.db.prepare("DELETE FROM mcpServers WHERE serverId=?").run(id);
    });
  }
  private link(agent: string, id: string) {
    return this.db
      .prepare("SELECT connectionId,revision FROM mcpConnections WHERE agentId=? AND serverId=?")
      .get(agent, id) as { connectionId: string; revision: string } | undefined;
  }
  connections(agent: string) {
    this.history.agent(agent);
    return this.db
      .prepare("SELECT serverId FROM mcpConnections WHERE agentId=? ORDER BY rowid")
      .all(agent)
      .map((row) => this.connection(agent, String(row.serverId)));
  }
  enabled(agentId: string) {
    return !!this.db
      .prepare(
        "SELECT 1 FROM mcpAccess JOIN mcpConnections USING(connectionId) WHERE agentId=? LIMIT 1",
      )
      .get(agentId);
  }
  connection(agentId: string, serverId: string): Connection {
    this.history.agent(agentId);
    const { revision: serverRevision, catalogRevision } = this.read(serverId);
    const link = this.link(agentId, serverId);
    if (!link) throw new HistoryError("mcp_connection_not_found");
    const access = this.db
      .prepare(`SELECT t.name,coalesce(a.level,'disabled') AS level FROM mcpTools t
      LEFT JOIN mcpAccess a ON a.toolId=t.toolId AND a.connectionId=? WHERE t.serverId=? ORDER BY t.rowid`)
      .all(link.connectionId, serverId) as Connection["access"];
    return { agentId, serverId, revision: link.revision, serverRevision, catalogRevision, access };
  }
  private membership(id: string) {
    this.db.prepare("UPDATE mcpServers SET revision=? WHERE serverId=?").run(randomUUID(), id);
  }
  save(agent: string, id: string, input: Connect | Replace) {
    return this.history.transaction(() => {
      this.history.agent(agent);
      if (
        "serverId" in input
          ? input.serverId !== id || !connect.safeParse(input).success
          : !replace.safeParse(input).success
      )
        throw new HistoryError("invalid_request");
      const row = this.read(id);
      const link = this.link(agent, id);
      if ("revision" in input) {
        if (!link) throw new HistoryError("mcp_connection_not_found");
        current(link.revision, input.revision);
      } else if (link) throw new HistoryError("mcp_conflict");
      current(row.revision, input.serverRevision);
      current(row.catalogRevision, input.catalogRevision);
      const connectionId = link?.connectionId ?? randomUUID();
      if (link) {
        this.db.prepare("DELETE FROM mcpAccess WHERE connectionId=?").run(connectionId);
        this.db
          .prepare("UPDATE mcpConnections SET revision=? WHERE connectionId=?")
          .run(randomUUID(), connectionId);
      } else {
        this.db
          .prepare("INSERT INTO mcpConnections VALUES(?,?,?,?)")
          .run(connectionId, agent, id, randomUUID());
        this.membership(id);
      }
      const find = this.db.prepare("SELECT toolId FROM mcpTools WHERE serverId=? AND name=?");
      const grant = this.db.prepare("INSERT INTO mcpAccess VALUES(?,?,?)");
      for (const { name, level } of input.access) {
        const tool = find.get(id, name);
        if (!tool) throw new HistoryError("invalid_request");
        if (level !== "disabled") grant.run(connectionId, tool.toolId, level);
      }
      return this.connection(agent, id);
    });
  }
  disconnect(agent: string, id: string, revision: string) {
    this.history.transaction(() => {
      current(this.connection(agent, id).revision, revision);
      this.db.prepare("DELETE FROM mcpConnections WHERE agentId=? AND serverId=?").run(agent, id);
      this.membership(id);
    });
  }
  retire(agent: string) {
    for (const row of this.db
      .prepare("SELECT serverId FROM mcpConnections WHERE agentId=?")
      .all(agent))
      this.membership(String(row.serverId));
    this.db.prepare("DELETE FROM mcpConnections WHERE agentId=?").run(agent);
  }
}
