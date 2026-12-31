import { describe, expect, it } from "vite-plus/test";
import {
  assignments,
  bot,
  newConnection,
  settings,
  defaults,
  type Group,
  type Settings,
} from "./policy";
const agentId = crypto.randomUUID();
const base = defaults();
const group: Group = {
  chatId: "-100123456789012345",
  topicScope: "all",
  audience: { kind: "everyone" },
  response: "addressed",
  topics: [{ topicId: "general" }, { topicId: "99", audience: { kind: "selected", users: [] } }],
};
const config = { ...base, groups: [group] };
describe("Telegram rules", () => {
  it("creates independent disabled pairs and rejects nested selectors", () => {
    const first = newConnection(agentId);
    const second = newConnection(crypto.randomUUID());
    expect(first).toEqual({ agentId, enabled: false, settings: base });
    first.settings.private.users.push("1");
    expect(second.settings.private).toEqual({ enabled: false, users: [] });
    expect(bot.parse({ ...b, connections: [first, second] }).connections).toEqual([first, second]);
    expect(bot.safeParse({ ...b, connections: [first, first] }).success).toBe(false);
    for (const invalid of [
      { agentId },
      { groups: [{ ...group, agentId }] },
      { groups: [{ ...group, topics: [{ topicId: "general", agentId }] }] },
    ])
      expect(settings.safeParse({ ...config, ...invalid }).success).toBe(false);
  });
  it("preserves decimal identifiers, General, inheritance and empty selections", () => {
    const edit = { ...config, private: { enabled: true, users: ["9223372036854775807"] } };
    expect(settings.parse(edit)).toEqual(edit);
  });
  it("rejects ambiguous selections and noncanonical IDs", () => {
    for (const invalid of [
      { groups: [group, group] },
      { groups: [{ ...group, topics: [...group.topics, ...group.topics] }] },
      ...["0", "1", "-00", "-01", 5, "-1.1"].map((chatId) => ({ groups: [{ ...group, chatId }] })),
      ...["-3", "01", "0", 1, "1e9"].map((id) => ({ private: { enabled: true, users: [id] } })),
      { whoCanApprove: { kind: "nobody", users: [] } },
      { persistent: true },
      ...[[], ["unknown"], ["original", "original"], ["mention", "any"]].map((triggers) => ({
        steering: { who: "author", triggers },
      })),
    ])
      expect(settings.safeParse({ ...config, ...invalid }).success).toBe(false);
  });
});
import { access, addressed, effective, type Bot } from "./policy";
import type { Incoming } from "./normalize";
const b: Bot = {
  botId: crypto.randomUUID(),
  revision: 1,
  identity: { id: "9", usernames: ["bot"], privacy: true, privateTopics: false, canJoin: true },
  connections: [{ agentId, enabled: true, settings: config }],
  status: "polling",
  diagnostic: null,
};
function configured(settings: Settings): Bot {
  return { ...b, connections: [{ agentId, enabled: true, settings }] };
}
const m: Incoming = {
  chatId: group.chatId,
  topicId: "general",
  private: false,
  senderId: "1",
  sender: "Anna",
  messageId: "12",
  text: "hi",
  date: 1,
  mention: false,
  replyBot: false,
  addressedCommand: false,
  command: undefined,
  argument: undefined,
  replyId: undefined,
  chatName: undefined,
  topicName: undefined,
};
it("checks all audience and address combinations at each location", () => {
  for (const topicId of ["root", "general", "78"])
    for (const response of ["all", "addressed"] as const)
      for (const kind of ["everyone", "selected"] as const)
        for (const senderId of ["1", "2"])
          for (const mention of [true, false]) {
            const rule = {
              response,
              audience: kind === "everyone" ? { kind } : { kind, users: ["1"] },
            };
            const g: Group =
              topicId === "root"
                ? { ...group, ...rule, topics: [] }
                : { ...group, topics: [{ topicId, ...rule }] };
            const message = { ...m, topicId, senderId, mention };
            const p = access(configured({ ...base, groups: [g] }), message, senderId);
            expect(!!p && addressed(p, message)).toBe(
              (senderId === "1" || kind === "everyone") && (mention || response === "all"),
            );
          }
});
it("fails closed without falling back to parent grants", () => {
  const dm = { ...m, private: true, chatId: "1" };
  for (const where of [m, dm]) expect(access(configured(base), where, "1")).toBeUndefined();
  expect(
    access({ ...b, connections: [{ ...b.connections[0], enabled: false }] }, m, "1"),
  ).toBeUndefined();
  expect(access(b, { ...m, topicId: "99" }, "1")).toBeUndefined();
  const s = {
    ...config,
    private: { enabled: true, users: ["1", "2"] },
    groups: [
      {
        ...group,
        topicScope: "selected" as const,

        topics: [
          {
            topicId: "99",

            audience: { kind: "selected" as const, users: ["3"] },
          },
        ],
      },
    ],
  };
  const bot = configured(s);
  expect(access(bot, dm, "1")?.agentId).toBe(agentId);
  expect(access(bot, { ...dm, chatId: "3" }, "3")).toBeUndefined();
  expect(access(bot, m, "3")).toBeUndefined();
  expect(access(bot, { ...m, topicId: "99" }, "1")).toBeUndefined();
  expect(access(bot, { ...m, topicId: "99" }, "3")?.agentId).toBe(agentId);
  expect(
    effective(configured({ ...s, groups: [{ ...group, topicScope: "selected", topics: [] }] }), m),
  ).toBeUndefined();
});
import { disposition, canReview, type Reviewers } from "./policy";
const active = { senderId: "1", messageId: "10" };
const override = (values: Partial<Group>): Bot =>
  configured({ ...config, groups: [{ ...group, ...values }] });
it("resolves busy modes and triggers independently of decisions", () => {
  const dm = { ...m, private: true, chatId: "1" };
  const direct = configured({ ...base, private: { enabled: true, users: ["1"] } });
  expect(disposition(direct, dm, active)).toBe("steer");
  expect(
    disposition(configured({ ...direct.connections[0].settings, busy: "queue" }), dm, active),
  ).toBe("queue");
  const follow = { ...m, replyBot: true, senderId: "2" };
  const topic = override({
    busy: "queue",
    topics: [
      { topicId: "general", busy: "steer", steering: { who: "everyone", triggers: ["bot"] } },
    ],
  });
  expect(disposition(topic, follow, active)).toBe("steer");
  expect(disposition(topic, { ...follow, topicId: "9" }, active)).toBe("queue");
  expect(disposition(topic, { ...follow, replyBot: false, mention: true }, active)).toBe("queue");
  for (const triggers of [
    "any",
    ["mention"],
    ["original"],
    ["bot"],
    ["original", "bot", "mention"],
  ] as const) {
    const bot = override({
      steering: { who: "author", triggers: triggers === "any" ? triggers : [...triggers] },
    });
    expect(disposition(bot, { ...m, replyId: "10" }, active)).toBe(
      triggers !== "any" && triggers.some((t) => t === "original") ? "steer" : "ignore",
    );
    expect(disposition(bot, { ...m, addressedCommand: true }, active)).toBe(
      triggers === "any" ? "steer" : "queue",
    );
  }
});
it("uses the same reviewer gate for every offered choice and follows ownership", () => {
  for (const policy of [
    { kind: "everyone" },
    { kind: "author" },
    { kind: "selected", users: ["2"] },
    { kind: "selected", users: [] },
    { kind: "nobody" },
  ] satisfies Reviewers[]) {
    for (const author of ["1", "2"])
      for (const actor of ["1", "2"]) {
        const allowed =
          policy.kind === "everyone" ||
          (policy.kind === "author" && author === actor) ||
          (policy.kind === "selected" && policy.users.includes(actor));
        const bot = override({ whoCanApprove: policy });
        expect(canReview(bot, m, actor, author)).toBe(allowed);
        expect(
          canReview(
            override({ whoCanApprove: policy, audience: { kind: "selected", users: [] } }),
            m,
            actor,
            author,
          ),
        ).toBe(false);
      }
  }
  expect(
    canReview(
      override({ topics: [{ topicId: "general", whoCanApprove: { kind: "nobody" } }] }),
      m,
      "1",
      "1",
    ),
  ).toBe(false);
  expect(canReview(b, m, "2", "1")).toBe(true);
});
it("compares Anna and Boris before and after ownership and trigger changes", () => {
  const inputs = [{ mention: true }, { replyId: "10" }, { replyBot: true }, {}, { replyId: "11" }];
  for (const response of ["all", "addressed"] as const)
    for (const senderId of ["1", "2"]) {
      const owner = senderId === "1",
        plain = response === "all" ? "queue" : "ignore";
      const run = (edit: Partial<Group>, author?: typeof active) =>
        inputs.map((fields) =>
          disposition(override({ response, ...edit }), { ...m, senderId, ...fields }, author),
        );
      expect(run({}, active)).toEqual([
        owner ? "steer" : "queue",
        owner ? "steer" : plain,
        "queue",
        plain,
        plain,
      ]);
      const idle = response === "all" ? "start" : "ignore";
      expect(run({})).toEqual(["start", idle, "start", idle, idle]);
      expect(run({}, { senderId: "2", messageId: "11" })).toEqual([
        owner ? "queue" : "steer",
        plain,
        "queue",
        plain,
        owner ? plain : "steer",
      ]);
      expect(run({ busy: "queue" }, active)).toEqual(["queue", plain, "queue", plain, plain]);
      expect(run({ steering: { who: "everyone", triggers: ["mention"] } }, active)).toEqual([
        "steer",
        plain,
        "queue",
        plain,
        plain,
      ]);
      expect(
        run({ steering: { who: "everyone", triggers: ["mention", "original"] } }, active),
      ).toEqual(["steer", "steer", "queue", plain, plain]);
      expect(run({ audience: { kind: "selected", users: [] } }, active)).toEqual(
        inputs.map(() => "ignore"),
      );
    }
});

it("indexes all reservations per bot, including disabled private chats and topic overrides", () => {
  const a = newConnection(agentId),
    other = newConnection(crypto.randomUUID());
  a.settings.private.users = ["1"];
  other.settings.private.users = ["2"];
  a.settings.groups = [{ ...group, topics: [{ topicId: "99" }] }];
  other.settings.groups = [{ ...group, topicScope: "selected", topics: [{ topicId: "general" }] }];
  const index = assignments([a, other]);
  expect(index.conflicts).toEqual([]);
  for (const topicId of ["root", "99", "777"]) {
    expect(index.owner({ ...m, topicId })).toBe(a);
    expect(index.owner({ private: true, chatId: "1", topicId })).toBe(a);
    expect(index.owner({ private: true, chatId: "2", topicId })).toBe(other);
  }
  expect(index.owner(m)).toBe(other);
  expect(index.owner({ ...m, chatId: "-1" })).toBeUndefined();
  const secondBot = { ...other, settings: a.settings };
  expect(assignments([secondBot]).owner(m)).toBe(secondBot);
  expect(assignments([a, secondBot]).conflicts).toEqual(
    ["private", "all", "topic"].map((kind) => ({
      kind,
      ownerId: agentId,
      agentId: other.agentId,
      ...(kind === "private" ? { userId: "1" } : { chatId: m.chatId }),
      ...(kind === "topic" ? { topicId: "99" } : {}),
    })),
  );
});

it("never retries an open group after a restricted exception fails", () => {
  const wide = override({ response: "all", topics: [] });
  const restricted = newConnection(crypto.randomUUID());
  restricted.settings.groups = [
    {
      ...group,
      topicScope: "selected",
      audience: { kind: "selected", users: ["1"] },
      topics: [{ topicId: "general" }],
    },
  ];
  wide.connections.push(restricted);
  for (const enabled of [false, true])
    for (const busy of ["steer", "queue"] as const) {
      restricted.enabled = enabled;
      restricted.settings.busy = busy;
      restricted.settings.whoCanApprove = { kind: "nobody" };
      for (const senderId of ["1", "2"]) {
        const allowed = enabled && senderId === "1";
        const message = { ...m, senderId };
        expect(access(wide, message, senderId)?.agentId).toBe(
          allowed ? restricted.agentId : undefined,
        );
        expect(disposition(wide, message)).toBe("ignore");
        expect(disposition(wide, { ...message, mention: true }, active)).toBe(
          allowed ? busy : "ignore",
        );
        expect(disposition(wide, { ...message, replyId: "10" }, active)).toBe(
          allowed && busy === "steer" ? "steer" : "ignore",
        );
        expect(canReview(wide, message, senderId, "1")).toBe(false);
        expect(canReview(wide, { ...message, topicId: "777" }, senderId, "1")).toBe(true);
      }
    }
});
