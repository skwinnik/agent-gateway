import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { assignments, bot, defaults, group, settings, type Connection, type Group } from "./policy";

const target = { agentId: z.uuidv4().optional() };
const legacyGroup = group.extend({
  ...target,
  topics: z.array(group.shape.topics.element.extend(target)),
});
const legacy = bot.omit({ connections: true }).extend({
  settings: settings.extend({ agentId: z.uuidv4(), groups: z.array(legacyGroup) }),
});

export function convert(value: unknown) {
  const { settings: policy, ...account } = legacy.parse(value);
  const { agentId: primary, groups, private: direct, ...behavior } = policy;
  const connections = new Map<string, Connection>();
  function destination(agentId: string) {
    let c = connections.get(agentId);
    if (!c) {
      c = { agentId, enabled: true, settings: { ...defaults(), ...behavior } };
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
  const result = bot.parse({ ...account, connections: [...connections.values()] });
  if (assignments(result.connections).conflicts.length)
    throw Error("Invalid Telegram assignments.");
  return result;
}

// The caller owns the startup transaction. A failure rolls back the DDL as well as the data.
export function migrateTelegram(db: DatabaseSync) {
  if (
    db.prepare("SELECT 1 FROM pragma_table_info('telegramBots') WHERE name='policyVersion'").get()
  )
    return;
  try {
    db.exec(`
      ALTER TABLE telegramBots ADD COLUMN policyVersion INTEGER NOT NULL DEFAULT 2;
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
    const save = db.prepare("UPDATE telegramBots SET data=?,activations=? WHERE botId=?");
    for (const row of db.prepare("SELECT botId,data,activated FROM telegramBots").all()) {
      const b = convert(JSON.parse(String(row.data)));
      const times = Object.fromEntries(b.connections.map((c) => [c.agentId, row.activated ?? 0]));
      save.run(JSON.stringify(b), JSON.stringify(times), row.botId);
    }
  } catch {
    throw Error(
      "Telegram settings upgrade failed. Restore the stopped database and matching key before retrying.",
    );
  }
}
