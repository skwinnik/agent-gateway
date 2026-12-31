import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import {
  assignments,
  bot,
  defaults,
  group,
  hasEnabledConnection,
  settings,
  type Bot,
  type Connection,
  type Group,
} from "./policy";

const target = { agentId: z.uuidv4().optional() };
const legacyGroup = group.extend({
  ...target,
  topics: z.array(group.shape.topics.element.extend(target)),
});
const version2 = bot.extend({
  enabled: z.boolean(),
  status: z.enum(["disabled", "connecting", "polling", "error"]),
});
const legacy = version2.omit({ connections: true }).extend({
  settings: settings.extend({ agentId: z.uuidv4(), groups: z.array(legacyGroup) }),
});

function upgraded(account: Omit<Bot, "connections" | "status">, connections: Connection[]): Bot {
  if (assignments(connections).conflicts.length) throw Error("Invalid Telegram assignments.");
  return bot.parse({
    ...account,
    connections,
    status: hasEnabledConnection({ connections }) ? "connecting" : "idle",
    diagnostic: null,
  });
}

function convertConnections(value: unknown) {
  const { enabled, connections, ...account } = version2.parse(value);
  if (!enabled) for (const c of connections) c.enabled = false;
  return upgraded(account, connections);
}

export function convert(value: unknown) {
  const { enabled, settings: policy, ...account } = legacy.parse(value);
  const { agentId: primary, groups, private: direct, ...behavior } = policy;
  const connections = new Map<string, Connection>();
  function destination(agentId: string) {
    let c = connections.get(agentId);
    if (!c) {
      c = { agentId, enabled, settings: { ...defaults(), ...behavior } };
      connections.set(agentId, c);
    }
    return c.settings;
  }
  destination(primary).private = direct;
  for (const { agentId = primary, topics, ...parent } of groups) {
    const local: Group = { ...parent, topics: [] };
    destination(agentId).groups.push(local);
    const copies = new Map([[agentId, local]]);
    for (const { agentId: owner = agentId, ...topic } of topics) {
      let copy = copies.get(owner);
      if (!copy) {
        copy = { ...parent, topicScope: "selected", topics: [] };
        copies.set(owner, copy);
        destination(owner).groups.push(copy);
      }
      copy.topics.push(topic);
    }
  }
  return upgraded(account, [...connections.values()]);
}

// The caller owns the startup transaction. A failure rolls back the DDL as well as the data.
export function migrateTelegram(db: DatabaseSync) {
  const columns = db
    .prepare("PRAGMA table_info(telegramBots)")
    .all()
    .map((c) => c.name);
  if (!columns.includes("activated")) return;
  const singlePolicy = !columns.includes("policyVersion");
  try {
    if (singlePolicy)
      db.exec(`
      ALTER TABLE telegramBots ADD COLUMN policyVersion INTEGER NOT NULL DEFAULT 3;
      ALTER TABLE telegramBots ADD COLUMN activations TEXT NOT NULL DEFAULT '{}';
      ALTER TABLE telegramDiscoveries ADD COLUMN agentId TEXT;
      DELETE FROM telegramDiscoveries;
      ALTER TABLE telegramDelivery ADD COLUMN agentId TEXT;
      UPDATE telegramDelivery SET agentId=(
        SELECT agentId FROM telegramRoutes r WHERE r.conversationId=telegramDelivery.conversationId
        AND r.botId=telegramDelivery.botId
      );
      UPDATE telegramDelivery SET state='suppressed' WHERE agentId IS NULL AND state='pending';
    `);
    const save = db.prepare(
      "UPDATE telegramBots SET data=?,activations=?,policyVersion=3 WHERE botId=?",
    );
    const rows = db
      .prepare("SELECT botId,data,activated,activations,policyVersion FROM telegramBots")
      .all();
    for (const row of rows) {
      if (!singlePolicy && row.policyVersion !== 2)
        throw Error("Unexpected Telegram policy version.");
      const data = JSON.parse(String(row.data));
      const b = singlePolicy ? convert(data) : convertConnections(data);
      const prior = z
        .record(z.uuidv4(), z.int().nonnegative())
        .parse(JSON.parse(String(row.activations)));
      const times: Record<string, number> = {};
      for (const c of b.connections) {
        if (c.enabled) times[c.agentId] = Math.max(Number(row.activated), prior[c.agentId] ?? 0);
      }
      save.run(JSON.stringify(b), JSON.stringify(times), row.botId);
    }
    db.exec("ALTER TABLE telegramBots DROP COLUMN activated");
  } catch {
    throw Error(
      "Telegram settings upgrade failed. Restore the stopped database and matching key before retrying.",
    );
  }
}
