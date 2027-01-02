import { expect, test } from "vite-plus/test";
import { claims, defaults, type Connection, type Group } from "../telegram/policy";
import { planSettings, sameAudience } from "./telegram-assignments";

const group: Group = {
  chatId: "-10",
  topicScope: "all",
  response: "addressed",
  audience: { kind: "selected", users: ["1", "2"] },
  topics: [{ topicId: "general" }, { topicId: "8" }],
};
const source: Connection = {
  agentId: "source",
  enabled: false,
  settings: { ...defaults(), private: { enabled: false, users: ["1", "2"] }, groups: [group] },
};
const target: Connection = {
  agentId: "target",
  enabled: true,
  settings: defaults(),
};

test("moves only exact claims, resolves inherited audiences and keeps untouched exceptions", () => {
  const { moves, changes, assignments } = planSettings(claims(source).reverse(), target, {
    ...defaults(),
    private: { enabled: true, users: ["2"] },
    groups: [{ ...group, audience: { kind: "everyone" }, topics: [{ topicId: "general" }] }],
  });
  expect(moves).toEqual([
    { kind: "private", userId: "2", fromAgentId: "source" },
    { kind: "all", chatId: "-10", fromAgentId: "source" },
    { kind: "topic", chatId: "-10", topicId: "general", fromAgentId: "source" },
  ]);
  expect(changes).toMatchObject([
    {
      kind: "move",
      before: { ownerId: "source", enabled: false, privateEnabled: false },
      after: { ownerId: "target", enabled: true, privateEnabled: true },
    },
    {
      kind: "move",
      before: { kind: "all" },
      unchanged: [{ kind: "topic", topicId: "8", ownerId: "source" }],
    },
    {
      kind: "move",
      before: { topicId: "general", audience: group.audience },
      after: { audience: { kind: "everyone" } },
    },
  ]);
  expect(assignments).toContainEqual(expect.objectContaining({ userId: "1", ownerId: "source" }));
});

test("resolves a release against the final default or no successor", () => {
  const changed: Group = { ...group, topics: [], audience: { kind: "selected", users: [] } };
  const plan = planSettings(claims(source), source, { ...defaults(), groups: [changed] });
  expect(plan.moves).toEqual([]);
  expect(plan.changes).toMatchObject(
    ["general", "8"].map((topicId) => ({
      kind: "release",
      before: { topicId, ownerId: "source" },
      after: { kind: "all", ownerId: "source", audience: changed.audience },
    })),
  );
  const removed = planSettings(claims(source), source, defaults());
  expect(removed.changes.map((c) => c.after)).toEqual([undefined, undefined]);
});

test("compares selected audience IDs independently of order and names", () => {
  expect(sameAudience(group.audience, { kind: "selected", users: ["2", "1"] })).toBe(true);
  expect(sameAudience(group.audience, { kind: "selected", users: ["1", "3"] })).toBe(false);
  expect(sameAudience({ kind: "everyone" }, { kind: "selected", users: [] })).toBe(false);
});
