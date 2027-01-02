import { randomUUID as uuid } from "node:crypto";
import { expect, test } from "vite-plus/test";
import { Store } from "../store";
import { fixture, readTool } from "./fixture";
import { Catalogs } from "./catalogs";
import { sessionLimits, type McpDeclaration } from "@agent-gateway/protocol";

test("pages by bytes and binds opaque handles only to the reviewed catalog and owner", async () => {
  const store = new Store(":memory:"),
    f = await fixture(),
    catalogs = new Catalogs(store);
  try {
    const { daemonId } = store.create("Studio");
    const agent = () =>
      store.history.createAgent({
        daemonId,
        runtimeId: "local",
        workspace: "scratch",
        name: "Test",
      }).agentId;
    const a = agent(),
      b = agent(),
      names = ["get.issue", "get issue", "a".repeat(300)];
    f.page = async () => ({
      tools: names.map((name) => ({ ...readTool, name, description: "界".repeat(24000) })),
    });
    const add = async () => {
      const saved = store.mcp.create(f.settings),
        id = saved.serverId;
      await store.mcp.check(id, saved.revision, true);
      return id;
    };
    const first = await add(),
      second = await add();
    const grant = (agentId: string, serverId: string, tools: string[]) => {
      const { revision: serverRevision, catalogRevision } = store.mcp.get(serverId);
      store.mcp.save(agentId, serverId, {
        serverId,
        serverRevision,
        catalogRevision,
        access: tools.map((name) => ({ name, level: "ask" })),
      });
    };
    grant(a, first, names);
    grant(a, second, names);
    grant(b, second, names.slice(0, 1));
    const setup = (agentId: string) => {
      const id = store.history.createConversation(agentId).conversationId;
      const { turn } = store.turns.submit(id, uuid(), "hello", () => ({
        daemonId,
        generation: 1,
        instanceId: uuid(),
      }));
      const row = store.turns.scoped(id, turn.turnId);
      const owner = store.turns.identity(row),
        catalogId = catalogs.prepare(row, agentId, true)!;
      return { owner, catalogId, offset: 0 };
    };
    const collect = (params: ReturnType<typeof setup>) => {
      const all: McpDeclaration[] = [];
      for (;;) {
        const result = catalogs.page(params, Date.now());
        if (result.kind !== "page") throw Error();
        expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThan(sessionLimits.frame);
        all.push(...result.tools);
        if (!result.next) return all;
        params.offset = result.next;
      }
    };
    const input = setup(a),
      other = setup(b);
    expect(catalogs.page({ ...input, owner: other.owner }, Date.now()).kind).toBe("failure");
    const all = collect(input),
      own = collect(other);
    expect(all).toHaveLength(6);
    expect(own).toHaveLength(1);
    expect(new Set(all.map((t) => t.name)).size).toBe(6);
    expect(all.every((t) => /^[\w-]{1,64}$/.test(t.name))).toBe(true);
    expect(all.some((t) => t.handle === own[0].handle)).toBe(false);
    expect(JSON.stringify(all)).not.toContain("private-token");
    const renamed = store.mcp.edit(first, {
      revision: store.mcp.get(first).revision,
      name: "Renamed",
    });
    expect(collect(setup(a)).map((t) => t.name)).toEqual(all.map((t) => t.name));
    const later = setup(a),
      page = catalogs.page(later, Date.now());
    if (page.kind !== "page" || !page.next) throw Error();
    await store.mcp.check(first, renamed.revision, true);
    expect(catalogs.page({ ...later, offset: page.next }, Date.now()).kind).toBe("failure");
  } finally {
    store.close();
    f.close();
  }
});
