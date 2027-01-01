import {
  mkdtempSync,
  readFileSync,
  statSync,
  rmSync,
  chmodSync,
  symlinkSync,
  unlinkSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, it, vi } from "vite-plus/test";
import { Store } from "../store";
import { TelegramApi, telegramFailure } from "./api";

it.each([undefined, 0, 400, 401, 404, 409, 429])(
  "retains only the safe Telegram failure for %s",
  async (code) => {
    const api = new TelegramApi(async (url) => {
      if (!code) throw Error(url as string);
      return Response.json({
        ok: false,
        error_code: code,
        description: url,
        parameters: { retry_after: 7 },
      });
    });
    const result = await api
      .inspect(code === undefined ? "sensitive" : "1:sensitive")
      .catch((e: unknown) => e);
    expect(result).toMatchObject({
      code:
        code === undefined || [400, 401, 404].includes(code)
          ? "invalid_bot_token"
          : "telegram_unavailable",
    });
    expect(telegramFailure(result)?.code).toBe(code);
    if (code === 429) expect(telegramFailure(result)?.retryAfter).toBe(7);
    expect(String(result) + JSON.stringify(result)).not.toMatch(/sensitive|telegram\.org|https:/);
  },
);

it("protects the key, binds credentials and rotates only a verified bot", async () => {
  const dir = mkdtempSync(join(tmpdir(), "tg-")),
    key = join(dir, "telegram.key"),
    file = join(dir, "store");
  const store = new Store(file),
    { bots } = store;
  try {
    const fake = vi.fn<typeof fetch>(async (url, init) => {
      expect(init?.redirect).toBe("error");
      if ((url as string).includes("offline")) throw Error(url as string);
      return Response.json(
        (url as string).includes("wrong")
          ? { ok: false, error_code: 401, description: url as string }
          : {
              ok: true,
              result: {
                is_bot: true,
                id: (url as string).includes("other") ? 2 : 1,
                username: "test_bot",
              },
            },
      );
    });
    bots.api = new TelegramApi(fake);
    const token = "1:sensitive",
      replacement = "1:replacement";
    const b = await bots.create(token),
      id = b.botId;
    expect(statSync(key).mode & 0o777).toBe(0o600);
    for (const [secret, code] of [
      ["1:offline", "telegram_unavailable"],
      ["1:wrong", "invalid_bot_token"],
      ["2:other", "telegram_identity_mismatch"],
    ]) {
      await expect(bots.edit(id, { revision: 1, token: secret })).rejects.toMatchObject({ code });
      expect(bots.token(id)).toBe(token);
    }
    await bots.edit(id, { revision: 1, token: replacement });
    expect(bots.token(id)).toBe(replacement);
    for (const value of [token, replacement]) {
      expect(readFileSync(file).includes(value)).toBe(false);
      expect(JSON.stringify(bots.list())).not.toContain(value);
    }
    chmodSync(key, 0o644);
    expect(() => bots.token(id)).toThrow("telegram.key");
    unlinkSync(key);
    expect(() => bots.token(id)).toThrow("telegram.key");
    symlinkSync(file, key);
    expect(() => bots.token(id)).toThrow("telegram.key");
    unlinkSync(key);
    await bots.edit(id, { revision: 2, token });
    bots.remove(id);
    expect(() => bots.token(id)).toThrow("No Telegram bot");
  } finally {
    store.close();
    rmSync(dir, { recursive: true });
  }
});

it("checks capability read-only, writes just the explicit flag and verifies the result", async () => {
  const token = "1:sensitive",
    me = { id: 1, is_bot: true, active_usernames: ["test_bot"] };
  const ok = (result: unknown) => Response.json({ ok: true, result });
  const transport = vi.fn<typeof fetch>(async () => ok(me));
  const api = new TelegramApi(transport),
    change = { enabled: true, beforeWrite: vi.fn() };
  await expect(api.manager(token, "1")).rejects.toMatchObject({
    code: "telegram_manager_unavailable",
  });
  await expect(api.manager(token, "2", change)).rejects.toMatchObject({
    code: "telegram_identity_mismatch",
  });
  const enabled = { ...me, can_manage_bots: true };
  transport.mockResolvedValueOnce(ok(enabled));
  expect(await api.manager(token, "1", change)).toMatchObject({ usernames: ["test_bot"] });
  expect(change.beforeWrite).not.toHaveBeenCalled();
  expect(transport.mock.calls.every(([url]) => (url as string).endsWith("/getMe"))).toBe(true);
  for (const result of [me, enabled, { ...enabled, id: 2 }]) {
    transport
      .mockResolvedValueOnce(ok(me))
      .mockResolvedValueOnce(ok(true))
      .mockResolvedValueOnce(ok(result));
    const attempt = api.manager(token, "1", change);
    if (result === enabled) await expect(attempt).resolves.toMatchObject({ id: "1" });
    else
      await expect(attempt).rejects.toMatchObject({
        code: result === me ? "telegram_manager_unavailable" : "telegram_identity_mismatch",
      });
    const [url, init] = transport.mock.calls.at(-2)!;
    expect(url as string).toMatch(/\/setMySettings$/);
    expect(JSON.parse(init?.body as string)).toEqual({ can_manage_bots: true });
  }
  for (const reply of [Response.json({ ok: false, error_code: 403, description: token }), null]) {
    transport.mockResolvedValueOnce(ok(me));
    if (reply) transport.mockResolvedValueOnce(reply);
    else transport.mockRejectedValueOnce(Error(token));
    const failure = await api.manager(token, "1", change).catch((error: Error) => error);
    expect(failure).toMatchObject({
      code: reply ? "telegram_manager_unavailable" : "telegram_unavailable",
    });
    expect((failure as Error).message).not.toContain(token);
  }
});

it("retains an HTTP 401 even without a Telegram error envelope", async () => {
  const api = new TelegramApi(async () => new Response(null, { status: 401 }));
  const error = await api.verify("1:sensitive").catch((e: unknown) => e);
  expect(error).toMatchObject({ code: "invalid_bot_token" });
  expect(telegramFailure(error)?.code).toBe(401);
});
