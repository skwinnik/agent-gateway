import { randomUUID } from "node:crypto";
import {
  mcpLimits,
  sameOwner,
  sessionLimits,
  type McpDeclaration,
  type McpRequest,
  type McpResult,
} from "@agent-gateway/protocol";
import { HistoryError } from "../history";
import type { Store } from "../store";
import type { McpTool } from "./contract";

type Row = ReturnType<Store["turns"]["scoped"]>;
type Item = { toolId: string; connectionId: string; tool: McpDeclaration };
type Setup = {
  id: string;
  agent: string;
  stamp: string;
  items: Item[];
  offset: number;
  listed: boolean;
};
const clean = (value: string) => value.replace(/[^A-Za-z0-9_-]+/g, "_");

export class Catalogs {
  private preparing = new Map<string, Setup>();
  constructor(private store: Store) {}
  private data(agent: string) {
    return this.store.bots.db
      .prepare(`SELECT t.toolId,c.connectionId,c.revision,s.configVersion,s.catalogRevision,t.prefix,t.definition
   FROM mcpAccess a JOIN mcpConnections c USING(connectionId) JOIN mcpTools t ON t.toolId=a.toolId AND t.serverId=c.serverId
   JOIN mcpServers s ON s.serverId=c.serverId WHERE c.agentId=? ORDER BY t.toolId LIMIT ?`)
      .iterate(agent, mcpLimits.tools + 1);
  }
  private build(agent: string) {
    const names = new Set<string>(),
      items: Item[] = [],
      versions: unknown[] = [];
    let bytes = 0;
    for (const row of this.data(agent)) {
      const { toolId, connectionId, definition, prefix, ...versionsUsed } = row;
      const original = JSON.parse(String(definition)) as McpTool;
      const readable = (clean(String(prefix)).slice(0, 12) + "_" + clean(original.name)).slice(
        0,
        43,
      );
      const suffix = String(toolId).replaceAll("-", "");
      let name = readable + "_" + suffix.slice(0, 20);
      if (names.has(name)) name = readable.slice(0, 31) + "_" + suffix;
      const tool = { ...original, name, handle: randomUUID() };
      bytes += Buffer.byteLength(JSON.stringify(tool)) + 1;
      if (names.has(name) || bytes > mcpLimits.catalog || items.length >= mcpLimits.tools)
        throw new HistoryError("invalid_request");
      names.add(name);
      items.push({ toolId: String(toolId), connectionId: String(connectionId), tool });
      versions.push([toolId, connectionId, versionsUsed]);
    }
    return { items, stamp: JSON.stringify(versions) };
  }
  prepare(row: Row, agent: string, dispatch: boolean) {
    const { items, stamp } = this.build(agent);
    if (dispatch) this.preparing.delete(row.turnId);
    if (!items.length) return;
    const id = randomUUID();
    if (dispatch)
      this.preparing.set(row.turnId, { id, agent, stamp, items, offset: 0, listed: false });
    return id;
  }
  page(
    { owner, catalogId, offset }: Extract<McpRequest, { method: "mcp.list" }>["params"],
    now: number,
  ): McpResult {
    const row = this.store.turns.row(owner.turnId),
      setup = this.preparing.get(owner.turnId);
    if (
      !row ||
      !sameOwner(row, owner) ||
      row.recoverBy ||
      row.deadline <= now ||
      row.state !== "preparing" ||
      !setup ||
      setup.id !== catalogId ||
      setup.offset !== offset ||
      setup.listed ||
      this.build(setup.agent).stamp !== setup.stamp
    )
      return { kind: "failure", reason: "denied" };
    const tools: McpDeclaration[] = [];
    let size = 1024;
    for (const { tool } of setup.items.slice(offset)) {
      size += Buffer.byteLength(JSON.stringify(tool)) + 1;
      if (size > sessionLimits.frame) break;
      tools.push(tool);
    }
    if (!tools.length) return { kind: "failure", reason: "unavailable" };
    setup.offset += tools.length;
    setup.listed = setup.offset === setup.items.length;
    return { kind: "page", tools, next: setup.listed ? null : setup.offset };
  }
  bind(row: Row) {
    const setup = this.preparing.get(row.turnId);
    this.preparing.delete(row.turnId);
    // Warm slots keep the handles issued at their last setup.
    if (!setup || !setup.offset) return true;
    if (!setup.listed || !row.sessionRef) return false;
    try {
      return this.store.history.transaction(() => {
        if (this.build(setup.agent).stamp !== setup.stamp) return false;
        const db = this.store.bots.db;
        db.prepare("DELETE FROM mcpIssued WHERE sessionRef=?").run(row.sessionRef);
        const add = db.prepare("INSERT INTO mcpIssued VALUES(?,?,?,?,?)");
        for (const item of setup.items)
          add.run(item.tool.handle, setup.id, row.sessionRef, item.connectionId, item.toolId);
        return true;
      });
    } catch {
      return false;
    }
  }
  prune() {
    for (const id of this.preparing.keys())
      if (this.store.turns.row(id)?.state !== "preparing") this.preparing.delete(id);
  }
}
