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
import { TelegramApi } from "./api";
it("protects the key, binds credentials and rotates only a verified bot", async () => {
  const dir = mkdtempSync(join(tmpdir(), "tg-")),
    key = join(dir, "telegram.key"),
    file = join(dir, "store");
  const store = new Store(file),
    { bots } = store;
  try {
    const { agentId } = store.history.createAgent({
      daemonId: store.create("Host").daemonId,
      name: "a",
      runtimeId: "work",
      workspace: "/app",
    });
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
    const b = await bots.create(token, agentId),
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
