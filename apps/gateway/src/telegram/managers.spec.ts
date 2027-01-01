import { expect, it } from "vite-plus/test";
import { resources } from "../resources";
import { setup } from "./fixture";

const me = { id: 1, is_bot: true, username: "test_bot", can_manage_bots: true };
const ok = (result: unknown) => Response.json({ ok: true, result });
it("requires local opt-in, preserves independent credentials and suspends links until removal", async () => {
  const f = await setup(),
    id = f.b.botId;
  f.fake.mockResolvedValueOnce(ok({ ...me, id: 2 }));
  const child = (await f.store.bots.create("2:child")).botId;
  expect(f.store.bots.managers.entry(child).status).toBe("off");
  f.reopen();
  const { bots } = f.store,
    { managers } = bots;
  expect(managers.entry(child).managerMode).toBe(false);
  f.fake.mockImplementation(async () => ok(me));
  const entry = await managers.mode(id, f.b.revision, true);
  const { revision } = entry;
  expect(entry).not.toHaveProperty("recoveryRequired");
  expect(
    resources.setManagementMode.result.safeParse({ ...entry, recoveryRequired: true }).success,
  ).toBe(false);
  expect(
    resources.getBotManagement.result.safeParse({
      accounts: [{ ...entry, recoveryRequired: true }],
    }).success,
  ).toBe(false);
  expect(revision).toBe(f.b.revision + 1);
  expect(bots.get(id).connections).toEqual(f.b.connections);
  expect(await managers.mode(id, revision, true)).toMatchObject({
    revision,
    managerMode: true,
    status: "connecting",
  });
  bots.db.prepare("INSERT INTO telegramManagedBots VALUES(?,?, '10',0)").run(child, id);
  f.fake
    .mockResolvedValueOnce(ok(me))
    .mockResolvedValueOnce(ok(true))
    .mockResolvedValueOnce(ok({ ...me, can_manage_bots: false }));
  expect((await managers.mode(id, revision, false)).status).toBe("off");
  expect(JSON.parse(f.fake.mock.calls.at(-2)?.[1]?.body as string)).toEqual({
    can_manage_bots: false,
  });
  expect(managers.entry(child).managedBy?.managerBotId).toBe(id);
  expect(bots.token(child)).toBe("2:child");
  bots.remove(id);
  expect(managers.entry(child).managedBy).toBeNull();
  expect(bots.token(child)).toBe("2:child");
});

it("reconciles an interrupted write explicitly and rejects concurrent or stale changes", async () => {
  const f = await setup(),
    { bots } = f.store,
    { managers } = bots,
    { botId: id, revision } = f.b;
  f.fake
    .mockResolvedValueOnce(ok({ ...me, can_manage_bots: false }))
    .mockResolvedValueOnce(ok(true))
    .mockRejectedValueOnce(Error("1:token"));
  const writing = managers.mode(id, revision, true);
  await expect(managers.mode(id, revision, true)).rejects.toMatchObject({
    code: "telegram_bot_changed",
  });
  await expect(writing).rejects.toMatchObject({ code: "telegram_unavailable" });
  expect(managers.entry(id)).toMatchObject({ status: "error", managerMode: false, revision });
  f.fake.mockResolvedValueOnce(ok(me));
  await managers.mode(id, revision, true);
  f.fake.mockClear();
  await expect(managers.mode(id, revision, false)).rejects.toMatchObject({
    code: "telegram_bot_changed",
  });
  expect(f.fake).not.toHaveBeenCalled();
  f.fake.mockResolvedValueOnce(ok(me));
  const disabling = managers.mode(id, revision + 1, false);
  f.update(f.settings);
  await expect(disabling).rejects.toMatchObject({ code: "telegram_bot_changed" });
  expect(f.fake).toHaveBeenCalledTimes(1);
  expect(managers.entry(id).managerMode).toBe(true);
});
