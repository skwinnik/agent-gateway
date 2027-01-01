import { expect, test } from "vite-plus/test";
import type { BotAccount, BotManagement } from "../resources";
import { botTree, hiddenAttention, type BotBranch } from "./telegram-tree";

function bot(botId: string): BotAccount {
  return {
    botId,
    revision: 1,
    identity: { id: "100", usernames: [botId], privacy: true, privateTopics: false, canJoin: true },
    connectedAgentIds: [],
    status: "idle",
    diagnostic: null,
  };
}

function account(botId: string, parent?: string, managerMode = false): BotManagement {
  return {
    botId,
    revision: 1,
    managerMode,
    status: managerMode ? "ready" : "off",
    managedBy: parent ? { managerBotId: parent, userChanged: false, reportedUserId: "55" } : null,
    requestIds: [],
    diagnostic: null,
  };
}

function paths(branches: BotBranch[], prefix = ""): string[] {
  return branches.flatMap(({ bot, children }) => {
    const path = prefix + bot.botId;
    return [path, ...paths(children, path + "/")];
  });
}

const bots = ["ops", "solo", "team", "studio", "other"].map(bot);
const accounts = [
  account("solo"),
  account("studio", undefined, true),
  account("other", "studio"),
  account("team", "studio", true),
  account("ops", "team"),
];

test("groups children at every depth in bot list order even when their managers arrive last", () => {
  const expected = ["solo", "studio", "studio/team", "studio/team/ops", "studio/other"];
  expect(paths(botTree(bots, accounts))).toEqual(expected);
  expect(paths(botTree(bots, [...accounts, account("studio")]))).toEqual(expected);
});

test("removing a manager promotes only its direct children", () => {
  const remaining = bots.filter((b) => b.botId !== "studio");
  const tree = botTree(remaining, [
    account("solo"),
    account("team", undefined, true),
    account("ops", "team"),
    account("other"),
  ]);
  expect(paths(tree)).toEqual(["solo", "team", "team/ops", "other"]);
  expect(tree.every((b) => !b.unresolved)).toBe(true);
});

test("keeps every account visible once when links, revisions or summary entries are missing", () => {
  const tree = botTree(
    [...bots, bot("solo")],
    [
      account("ops", "missing"),
      { ...account("solo"), revision: 2 },
      account("team", "studio", true),
    ],
  );
  expect(paths(tree)).toEqual(["ops", "solo", "studio", "studio/team", "other"]);
  expect(tree.every((b) => b.unresolved)).toBe(true);
  expect(paths(botTree(bots, []))).toEqual(bots.map((b) => b.botId));
});

test("breaks a cycle without losing or duplicating accounts", () => {
  const tree = botTree([bot("a"), bot("b")], [account("b", "a"), account("a", "b")]);
  expect(paths(tree)).toEqual(["a", "a/b"]);
  expect(tree[0].unresolved).toBe(true);
});

test("counts a nested bot once through synchronization and connection review", () => {
  const [ops, ...rest] = bots;
  const [solo, studio, other, team, child] = accounts;
  const review = { ...child, managedBy: { ...child.managedBy!, userChanged: true } };
  const count = (current: BotAccount, entry: BotManagement) =>
    hiddenAttention(botTree([current, ...rest], [solo, studio, other, team, entry])[1]);
  const working = { ...ops, status: "polling" as const };
  expect(count(working, child)).toBe(0);
  expect(
    count(
      { ...ops, status: "error", diagnostic: "Check the manager and rotate the token." },
      review,
    ),
  ).toBe(1);
  expect(count({ ...ops, status: "idle" }, review)).toBe(1);
  expect(count(working, child)).toBe(0);
});

test("nested issues count each hidden bot or request once, excluding the manager itself", () => {
  const tree = botTree(
    [{ ...bot("studio"), status: "error" }, bot("team"), { ...bot("ops"), status: "error" }],
    [
      account("studio"),
      account("team", "studio"),
      {
        ...account("ops", "team"),
        managedBy: { managerBotId: "team", userChanged: true, reportedUserId: "22" },
      },
    ],
    new Map([
      [
        "team",
        [
          { botId: "team", requestId: "review", state: "matched" },
          { botId: "team", requestId: "waiting", state: "waiting" },
        ],
      ],
    ]),
  );
  expect(hiddenAttention(tree[0])).toBe(2);
  expect(hiddenAttention(tree[0].children[0])).toBe(2);
});
