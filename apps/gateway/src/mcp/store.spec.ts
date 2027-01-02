import { mkdtempSync, readFileSync, rmSync, renameSync, statSync, copyFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vite-plus/test";
import { Store } from "../store";

const base = {
  name: "Tasks",
  url: "https://example.test/mcp",
  auth: "bearer" as const,
  token: "private-token",
  headers: [{ name: "X-Key", value: "private-header" }],
};
test("upgrades populated stores and isolates, masks and rotates MCP credentials across restarts", () => {
  const dir = mkdtempSync(join(tmpdir(), "gateway-mcp-")),
    path = join(dir, "gateway.db"),
    key = join(dir, "mcp.key");
  let store = new Store(path);
  try {
    const provider = store.providers.create({
      name: "Existing",
      auth: { mode: "none" },
      baseUrl: "https://example.test",
      headers: base.headers,
    });
    const sealed = store.bots.vault.seal("private-bot", "bot");
    const agent = store.history.createAgent({
      daemonId: store.create("Host").daemonId,
      runtimeId: "external",
      name: "Bot",
      workspace: "scratch",
    });
    store.close();
    const db = new DatabaseSync(path);
    db.exec(
      "DROP TABLE mcpIssued; DROP TABLE mcpAccess; DROP TABLE mcpConnections; DROP TABLE mcpTools; DROP TABLE mcpServers",
    );
    db.close();
    store = new Store(path);
    expect(store.history.agent(agent.agentId)).toEqual(agent);
    const saved = store.mcp.create(base),
      id = saved.serverId;
    expect(saved).toMatchObject({
      hasToken: true,
      headers: [{ name: "X-Key", hasValue: true }],
      agents: [],
      lastCheck: null,
    });
    expect(statSync(key).mode & 0o777).toBe(0o600);
    const renamed = store.mcp.edit(id, { revision: saved.revision, name: "Renamed" });
    expect(store.mcp.settings(id)).toEqual({ ...base, name: "Renamed" });
    const rotated = store.mcp.edit(id, {
      revision: renamed.revision,
      token: "private-next",
      headers: [{ name: "X-Key", value: "private-next-header" }],
    });
    store.close();
    store = new Store(path);
    expect(store.mcp.get(id)).toEqual(rotated);
    expect(store.mcp.settings(id)).toMatchObject({
      token: "private-next",
      headers: [{ value: "private-next-header" }],
    });
    expect(readFileSync(path, "utf8") + JSON.stringify([saved, store.mcp.list()])).not.toContain(
      "private-",
    );
    renameSync(key, key + ".bak");
    expect(() => store.mcp.settings(id)).toThrow("mcp.key");
    expect(() => store.mcp.create(base)).toThrow("mcp.key");
    copyFileSync(join(dir, "providers.key"), key);
    expect(() => store.mcp.settings(id)).toThrow("mcp.key");
    expect(store.providers.lookup(provider.providerId, null).headers).toEqual(base.headers);
    expect(store.bots.vault.open(sealed, "bot")).toBe("private-bot");
    const other = store.mcp.create({ name: "Public", url: base.url, auth: "none" });
    expect(store.mcp.settings(other.serverId).headers).toEqual([]);
    renameSync(key + ".bak", key);
    const sql = new DatabaseSync(path);
    sql.prepare("UPDATE mcpServers SET url=? WHERE serverId=?").run("https://other.test", id);
    sql.close();
    expect(() => store.mcp.settings(id)).toThrow("mcp.key");
  } finally {
    store.close();
    rmSync(dir, { recursive: true });
  }
});

import { fixture, readTool } from "./fixture";
import { randomUUID } from "node:crypto";

test("publishes only successful current refreshes and retires grants by exact definition", async () => {
  const f = await fixture(),
    dir = mkdtempSync(join(tmpdir(), "mcp-list-")),
    path = join(dir, "test.db");
  const store = new Store(path),
    db = new DatabaseSync(path),
    { mcp } = store;
  try {
    const saved = mcp.create(f.settings),
      id = saved.serverId;
    const run = (refresh = true) => mcp.check(id, mcp.get(id).revision, refresh);
    expect(await run(false)).toMatchObject({
      lastCheck: { operation: "check", status: "ok", toolCount: 1 },
      freshness: "unloaded",
      toolCount: 0,
    });
    expect(await run()).toMatchObject({ freshness: "current", toolCount: 1 });
    const agent = store.history.createAgent({
      daemonId: store.create("Host").daemonId,
      runtimeId: "external",
      name: "Bot",
      workspace: "scratch",
    });
    const link = randomUUID();
    db.prepare("INSERT INTO mcpConnections VALUES(?,?,?,?)").run(
      link,
      agent.agentId,
      id,
      randomUUID(),
    );
    db.prepare("INSERT INTO mcpAccess SELECT ?,toolId,'ask' FROM mcpTools").run(link);
    const granted = () =>
      db
        .prepare("SELECT name FROM mcpTools JOIN mcpAccess USING(toolId)")
        .all()
        .map((row) => row.name);
    const before = mcp.catalog(id);
    f.status = 401;
    await expect(run()).rejects.toMatchObject({ code: "mcp_auth_failed" });
    expect(mcp.catalog(id)).toEqual({ ...before, freshness: "stale" });
    expect(mcp.get(id).lastCheck).toMatchObject({
      operation: "refresh",
      status: "mcp_auth_failed",
    });
    await expect(run(false)).rejects.toMatchObject({ code: "mcp_auth_failed" });
    expect(mcp.get(id)).toMatchObject({
      freshness: "stale",
      lastCheck: { operation: "check", status: "mcp_auth_failed" },
    });
    f.status = 200;
    f.page = async () => ({
      tools: [
        {
          ...readTool,
          inputSchema: {
            required: ["id"],
            type: "object",
            properties: readTool.inputSchema.properties,
          },
        },
        { ...readTool, name: "write" },
      ],
    });
    expect((await run()).toolCount).toBe(2);
    expect(granted()).toEqual(["read"]);
    db.prepare(
      "INSERT INTO mcpAccess SELECT ?,toolId,'allow' FROM mcpTools WHERE name='write'",
    ).run(link);
    f.page = async () => ({ tools: [{ ...readTool, description: "Different" }] });
    await run();
    expect(granted()).toEqual([]);
    f.page = async () => ({ tools: [] });
    const pending = run();
    const renamed = mcp.edit(id, { revision: mcp.get(id).revision, name: "Changed" });
    await expect(pending).rejects.toMatchObject({ code: "mcp_conflict" });
    expect(mcp.get(id)).toEqual(renamed);
    expect(await run()).toMatchObject({ toolCount: 0, freshness: "current" });
    f.page = async () => ({ tools: [readTool] });
    const again = await run();
    expect(granted()).toEqual([]);
    const edit = { revision: again.revision, url: f.settings.url + "/different" };
    expect(() => mcp.edit(id, edit)).toThrow();
    expect(() =>
      mcp.edit(id, { ...edit, token: "replacement", headers: [{ name: "X-Key" }] }),
    ).toThrow();
    expect(mcp.edit(id, { ...edit, token: "replacement", headers: [] })).toMatchObject({
      toolCount: 0,
      freshness: "unloaded",
      agents: [{ agentId: agent.agentId }],
    });
  } finally {
    db.close();
    store.close();
    f.close();
    rmSync(dir, { recursive: true });
  }
});

test("shares one credential set with independent, revision-checked assignments and transactional cleanup", async () => {
  const f = await fixture(),
    store = new Store(":memory:"),
    { mcp, history } = store;
  try {
    const add = () =>
      history.createAgent({
        daemonId: store.create("Host").daemonId,
        runtimeId: "external",
        name: "Bot",
        workspace: "scratch",
      }).agentId;
    const a = add(),
      b = add(),
      first = mcp.create(f.settings),
      second = mcp.create(f.settings),
      id = first.serverId;
    const loaded = await mcp.check(id, first.revision, true);
    const selection = (serverId = id) => ({
      serverId,
      serverRevision: mcp.get(serverId).revision,
      catalogRevision: mcp.get(serverId).catalogRevision,
      access: [],
    });
    const chat = history.createConversation(a);
    const one = mcp.save(a, id, { ...selection(), access: [{ name: "read", level: "allow" }] });
    expect(() => mcp.remove(id, loaded.revision)).toThrow();
    expect(() => mcp.save(a, id, selection())).toThrow();
    const two = mcp.save(b, id, selection());
    expect(two.access[0].level).toBe("disabled");
    mcp.save(a, second.serverId, selection(second.serverId));
    expect(mcp.connections(a)).toHaveLength(2);
    const edit = {
      revision: one.revision,
      serverRevision: two.serverRevision,
      catalogRevision: two.catalogRevision,
      access: [],
    };
    expect(() =>
      mcp.save(a, id, { ...edit, access: [{ name: "ghost", level: "disabled" }] }),
    ).toThrow();
    expect(mcp.connection(a, id).access).toEqual(one.access);
    const changed = mcp.save(a, id, { ...edit, access: [{ name: "read", level: "ask" }] });
    expect(() => mcp.save(a, id, edit)).toThrow();
    expect(() => mcp.disconnect(a, id, one.revision)).toThrow();
    mcp.edit(id, { revision: changed.serverRevision, token: "replacement" });
    expect(mcp.settings(id).token).toBe("replacement");
    expect(mcp.connection(a, id).access[0].level).toBe("ask");
    expect(mcp.connection(b, id).access[0].level).toBe("disabled");
    const prior = mcp.connection(a, id);
    await mcp.check(id, prior.serverRevision, true);
    expect(() =>
      mcp.save(a, id, {
        ...edit,
        revision: prior.revision,
        serverRevision: mcp.get(id).revision,
        catalogRevision: prior.catalogRevision,
      }),
    ).toThrow();
    mcp.disconnect(a, id, changed.revision);
    expect(history.conversation(chat.conversationId)).toEqual(chat);
    expect(chat.canSend).toBe(true);
    const again = mcp.save(a, id, selection());
    expect(again.revision).not.toBe(changed.revision);
    expect(again.access[0].level).toBe("disabled");
    const before = mcp.get(id);
    expect(() =>
      history.transaction(() => {
        history.deleteAgent(a);
        throw new Error("rollback");
      }),
    ).toThrow();
    expect(mcp.get(id)).toEqual(before);
    history.deleteAgent(a);
    expect(mcp.get(id).agents.map((agent) => agent.agentId)).toEqual([b]);
    expect(mcp.get(second.serverId).agents).toEqual([]);
    expect(() => mcp.remove(id, before.revision)).toThrow();
    mcp.remove(id, mcp.get(id).revision);
    expect(mcp.connections(b)).toEqual([]);
    expect(history.agent(b).available).toBe(true);
  } finally {
    store.close();
    f.close();
  }
});
