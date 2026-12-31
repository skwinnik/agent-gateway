import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { onTestFinished, vi } from "vite-plus/test";
import { Coordinator } from "../coordinator";
import { Store } from "../store";
import { defaults, type Settings } from "./policy";
import { TelegramApi } from "./api";
import type { SessionCommand, Progress } from "@agent-gateway/protocol";
import type { Incoming } from "./normalize";

export async function setup() {
  const dir = mkdtempSync(join(tmpdir(), "telegram-")),
    file = join(dir, "test.db");
  let store = new Store(file);
  const daemonId = store.create("Work").daemonId;
  const agent = store.history.createAgent({
    daemonId,
    name: "Developer",
    runtimeId: "work",
    workspace: "/app",
  });
  const fake = vi.fn<typeof fetch>(async (url) =>
    Response.json({
      ok: true,
      result: { is_bot: true, id: (url as string).includes("bot2:") ? 2 : 1, username: "test_bot" },
    }),
  );
  store.bots.api = new TelegramApi(fake);
  const settings: Settings = {
    ...defaults(),
    private: { enabled: true, users: ["10", "20"] },
    groups: [
      {
        chatId: "-5",
        topicScope: "all" as const,
        topics: [],
        audience: { kind: "everyone" as const },
        response: "all" as const,
      },
    ],
  };
  function another(name = "Reviewer") {
    return store.history.createAgent({ daemonId, name, runtimeId: "work", workspace: "/app" })
      .agentId;
  }
  function pair(agentId = agent.agentId, botId: string = b.botId) {
    return store.bots.connection(agentId, botId);
  }
  function connectAgent(agentId: string, botId: string = b.botId) {
    return store.bots.connect(agentId, botId, store.bots.get(botId).revision);
  }
  function update(
    settings: Settings,
    agentId = agent.agentId,
    botId: string = b.botId,
    enabled?: boolean,
  ) {
    return store.bots.update(agentId, botId, {
      revision: store.bots.get(botId).revision,
      settings,
      enabled,
    });
  }
  function exception(agentId: string, topicId = "general", enabled = true) {
    return update(
      {
        ...defaults(),
        groups: [{ ...settings.groups[0], topicScope: "selected", topics: [{ topicId }] }],
      },
      agentId,
      b.botId,
      enabled,
    );
  }
  async function addBot(token: string) {
    const { botId } = await store.bots.create(token);
    connectAgent(agent.agentId, botId);
    const { revision } = update(settings, agent.agentId, botId, true);
    return store.bots.edit(botId, { revision, enabled: true });
  }
  const b: import("./policy").Bot = await addBot("1:token");
  const identity = { daemonId, generation: 1, instanceId: crypto.randomUUID() };
  const send = vi.fn((_cmd: SessionCommand) => true);
  const peer = { identity, send, steering: true };
  function connect() {
    const c = new Coordinator(store, () => true);
    c.connected(peer);
    return c;
  }
  let sessions = connect();
  onTestFinished(() => {
    sessions.close();
    store.close();
    rmSync(dir, { recursive: true });
  });
  let serial = 0;
  function message(fields: Partial<Incoming> = {}): Incoming {
    return {
      private: false,
      senderId: "10",
      sender: "Anna",
      messageId: String(++serial),
      text: "hello",
      date: Math.floor(Date.now() / 1000),
      chatId: "-5",
      topicId: "general",
      mention: false,
      replyBot: false,
      addressedCommand: false,
      argument: undefined,
      command: undefined,
      replyId: undefined,
      chatName: undefined,
      topicName: undefined,
      ...fields,
    };
  }
  function receive(fields: Partial<Incoming> = {}, botId = b.botId) {
    return store.routes.receive(botId, message(fields), sessions);
  }
  function start(fields: Partial<Incoming> = {}, botId = b.botId) {
    const result = receive(fields, botId);
    if (!result?.conversationId) throw Error("No conversation");
    return result.conversationId;
  }
  function progress(id: string, event: Progress) {
    const row = store.routes.active(id)!;
    sessions.receive(peer, {
      jsonrpc: "2.0",
      method: "sessions.progress",
      params: { owner: store.turns.identity(row), sequence: row.sequence + 1, event },
    });
  }
  function ready(id: string, steering = false) {
    const key = store.bots.db
      .prepare(
        "SELECT bindingId,sessionId FROM agentSessions WHERE conversationId=? AND retiredAt IS NULL",
      )
      .get(id);
    progress(id, {
      kind: "ready",
      steering,
      session: {
        bindingId: String(key?.bindingId ?? crypto.randomUUID()),
        sessionId: String(key?.sessionId ?? crypto.randomUUID()),
      },
    });
  }
  return {
    get store() {
      return store;
    },
    get sessions() {
      return sessions;
    },
    agent,
    addBot,
    pair,
    connectAgent,
    update,
    another,
    exception,
    b,
    settings,
    peer,
    send,
    message,
    receive,
    start,
    progress,
    ready,
    fake,
    reopen() {
      sessions.close();
      store.close();
      store = new Store(file);
      store.bots.api = new TelegramApi(fake);
      sessions = connect();
    },
  };
}
