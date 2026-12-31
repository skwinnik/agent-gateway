import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vite-plus/test";
import { readDirectory, saveEntry } from "./directory";
import { setup } from "./fixture";
import { telegramSchema } from "./schema";

test("the directory starts empty on fresh databases and never imports configured IDs", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(telegramSchema);
    expect(readDirectory(db)).toEqual({ users: [], groups: [] });
  } finally {
    db.close();
  }
  const t = await setup();
  t.reopen();
  expect(readDirectory(t.store.bots.db)).toEqual({ users: [], groups: [] });
  expect(t.pair().settings).toEqual(t.settings);
});

test("identities survive bot removal and restart, keeping topic keys local to a group", async () => {
  const t = await setup(),
    { db } = t.store.bots;
  const anna = { kind: "user", userId: "10", name: "Anna" } as const;
  saveEntry(db, { ...anna, name: "Jo" });
  saveEntry(db, anna);
  expect(saveEntry(db, { ...anna, name: null })).toEqual(anna);
  saveEntry(db, { ...anna, userId: "20" });
  const builds = {
    kind: "topic",
    chatId: "-5",
    topicId: "8",
    groupName: "Engineering",
    name: "Builds",
  } as const;
  saveEntry(db, builds);
  saveEntry(db, { ...builds, topicId: "general", name: "General" });
  saveEntry(db, { ...builds, chatId: "-6", groupName: "Support", name: null });
  saveEntry(db, { kind: "group", chatId: "-5", name: "Engineering team" });
  expect(saveEntry(db, { ...builds, groupName: null, name: "Deploy" })).toEqual({
    ...builds,
    groupName: "Engineering team",
    name: "Deploy",
  });
  t.store.bots.remove(t.b.botId);
  t.reopen();
  expect(readDirectory(t.store.bots.db)).toEqual({
    users: [
      { userId: "10", name: "Anna" },
      { userId: "20", name: "Anna" },
    ],
    groups: [
      {
        chatId: "-5",
        name: "Engineering team",
        topics: [
          { topicId: "8", name: "Deploy" },
          { topicId: "general", name: "General" },
        ],
      },
      { chatId: "-6", name: "Support", topics: [{ topicId: "8", name: null }] },
    ],
  });
});
