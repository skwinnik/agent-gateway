import { expect, it, vi } from "vite-plus/test";
import { HistoryError } from "../history";
import { setup } from "./fixture";
import type { Bots } from "./bots";

async function manager(bots: Bots, id: string) {
  const { revision } = await bots.managers.mode(id, bots.get(id).revision, true);
  bots.managers.health(id, null);
  return { revision, name: "A & B/#?", username: "MyBot" };
}
async function fixture() {
  const f = await setup();
  f.fake.mockImplementation(async (url) =>
    Response.json({
      ok: true,
      result: {
        is_bot: true,
        id: (url as string).includes("bot2:") ? 2 : 1,
        username: "test_bot",
        can_manage_bots: true,
      },
    }),
  );
  const { bots } = f.store,
    id = f.b.botId;
  return { f, bots, id, input: await manager(bots, id) };
}

it("validates and encodes a five-minute link scoped to the verified manager", async () => {
  const { bots, id, input } = await fixture(),
    { requests } = bots;
  for (const invalid of [
    { name: "" },
    { name: "\ud800" },
    { name: "a".repeat(65) },
    ...["abot", "a".repeat(30) + "bot", "HiBob", "@MyBot", "😃bot", "a-bot"].map((username) => ({
      username,
    })),
  ])
    await expect(requests.start(id, { ...input, ...invalid })).rejects.toMatchObject({
      code: "invalid_request",
    });
  const now = bots.now(),
    request = await requests.start(id, input);
  expect(request.creationUrl).toBe("https://t.me/newbot/test_bot/MyBot?name=A%20%26%20B%2F%23%3F");
  expect(Date.parse(request.expiresAt) - now).toBeGreaterThanOrEqual(300000);
  expect(requests.get(id, request.requestId)).not.toHaveProperty("creationUrl");
  await expect(requests.start(id, { ...input, username: "MYBOT" })).rejects.toMatchObject({
    code: "telegram_managed_request_conflict",
  });
  const other = (await bots.create("2:second")).botId;
  expect(() => requests.get(other, request.requestId)).toThrow(/belongs/);
  const second = await requests.start(other, await manager(bots, other));
  requests.cancel(id, request.requestId);
  expect(requests.get(id, request.requestId).state).toBe("cancelled");
  expect(() => requests.cancel(id, request.requestId)).toThrow(/cannot be used/);
  expect(requests.get(other, second.requestId).state).toBe("waiting");
  const unicode = await requests.start(id, { ...input, name: "🌱".repeat(64) });
  expect(new URL(unicode.creationUrl).searchParams.get("name")).toBe("🌱".repeat(64));
});

it("resumes live requests, invalidates on edits, expires and prunes terminal results", async () => {
  const { f, bots, id, input } = await fixture();
  const a = await bots.requests.start(id, input),
    b = await bots.requests.start(id, { ...input, username: "_1bot" });
  f.reopen();
  const next = f.store.bots;
  expect(next.managers.entry(id).requestIds.sort()).toEqual([a.requestId, b.requestId].sort());
  next.db
    .prepare("UPDATE telegramManagedRequests SET expires=? WHERE requestId=?")
    .run(Date.now(), a.requestId);
  f.update(f.settings);
  expect(next.requests.get(id, a.requestId).state).toBe("expired");
  expect(next.requests.get(id, b.requestId).state).toBe("invalidated");
  expect(next.managers.entry(id).requestIds).toEqual([]);
  next.db.exec("UPDATE telegramManagedRequests SET expires=0");
  expect(() => next.requests.get(id, a.requestId)).toThrow(/belongs/);
});

it("does not revive a request expiring during observation", async () => {
  const { bots, id, input } = await fixture();
  const request = await bots.requests.start(id, input);
  const expires = Date.parse(request.expiresAt);
  vi.spyOn(bots, "now")
    .mockReturnValueOnce(expires - 1)
    .mockReturnValue(expires);
  bots.requests.observe(bots.get(id), {
    bot: { id: 2, is_bot: true, username: "mybot" },
    user: { id: 77, is_bot: false },
  });
  expect(
    bots.db
      .prepare("SELECT state,candidate FROM telegramManagedRequests WHERE requestId=?")
      .get(request.requestId),
  ).toEqual({ state: "expired", candidate: null });
});
async function matched() {
  const data = await fixture(),
    { f, bots, id, input } = data;
  const { requestId } = await bots.requests.start(id, input);
  bots.requests.observe(bots.get(id), {
    bot: { id: 2, is_bot: true, username: "mybot" },
    user: { id: 77, is_bot: false },
  });
  const review = { revision: input.revision, telegramBotId: "2", creatorUserId: "77" };
  const child = { id: 2, is_bot: true, username: "MyBot" };
  let during = () => {};
  f.fake.mockImplementation(async (url) => {
    const token = (url as string).endsWith("getManagedBotToken");
    if (token) during();
    return Response.json({
      ok: true,
      result: token
        ? "2:child"
        : (url as string).includes("bot2:")
          ? child
          : { id: 1, is_bot: true, username: "test_bot", can_manage_bots: true },
    });
  });
  return {
    ...data,
    requestId,
    review,
    child,
    confirm: () => bots.requests.confirm(id, requestId, review),
    interrupt: (fn: () => void) => {
      during = fn;
    },
  };
}
it("requires both reviewed IDs and registers just once with recoverable success", async () => {
  const { f, bots, id, review, requestId, confirm } = await matched();
  f.fake.mockClear();
  await expect(
    bots.requests.confirm(id, requestId, { ...review, telegramBotId: "77", creatorUserId: "2" }),
  ).rejects.toMatchObject({ code: "telegram_managed_request_invalid" });
  expect(f.fake).not.toHaveBeenCalled();
  const results = await Promise.allSettled([confirm(), confirm()]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(
    JSON.parse(
      f.fake.mock.calls.find(([url]) => (url as string).endsWith("getManagedBotToken"))?.[1]
        ?.body as string,
    ),
  ).toEqual({ user_id: 2 });
  f.reopen();
  const next = f.store.bots;
  const [manager, child] = next.list();
  expect(next.list()).toHaveLength(2);
  expect(manager.revision).toBe(review.revision);
  expect(child).toMatchObject({ status: "idle", revision: 1, connections: [] });
  expect(next.row(child.botId).secret).not.toContain("2:child");
  expect(next.token(child.botId)).toBe("2:child");
  expect(next.requests.get(id, requestId)).toMatchObject({
    state: "confirmed",
    candidate: null,
    registeredBotId: child.botId,
  });
  expect(next.managers.entry(child.botId).managedBy?.reportedUserId).toBe("77");
});
it.each(["cancel", "expire", "delete", "duplicate", "key", "rollback", "username", "identity"])(
  "leaves no partial registration on %s",
  async (failure) => {
    const { bots, id, requestId, confirm, interrupt, child } = await matched();
    if (failure === "duplicate") await bots.create("2:manual");
    if (failure === "username") child.username = "wrongbot";
    if (failure === "identity") child.id = 3;
    if (failure === "rollback")
      bots.db.exec(
        "CREATE TRIGGER stop BEFORE INSERT ON telegramManagedBots BEGIN SELECT RAISE(ABORT,'stop'); END",
      );
    if (failure === "key")
      vi.spyOn(bots.vault, "seal").mockImplementationOnce(() => {
        throw new HistoryError("telegram_key_unavailable");
      });
    interrupt(() => {
      if (failure === "cancel") bots.requests.cancel(id, requestId);
      if (failure === "delete") bots.remove(id);
      if (failure === "expire")
        bots.db.prepare("UPDATE telegramManagedRequests SET expires=?").run(Date.now());
    });
    await expect(confirm()).rejects.toThrow();
    expect(bots.db.prepare("SELECT * FROM telegramManagedBots").all()).toEqual([]);
    expect(bots.list()).toHaveLength(failure === "duplicate" ? 2 : failure === "delete" ? 0 : 1);
    if (failure !== "delete")
      expect(bots.requests.get(id, requestId).state).toBe(
        failure === "cancel" ? "cancelled" : failure === "expire" ? "expired" : "matched",
      );
  },
);
