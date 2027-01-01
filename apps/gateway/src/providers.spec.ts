import { mkdtempSync, readFileSync, rmSync, renameSync, statSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vite-plus/test";
import { Store } from "./store";

test("isolates provider credentials, survives restart and fails closed on swapped or lost keys", () => {
  const dir = mkdtempSync(join(tmpdir(), "providers-"));
  const path = join(dir, "gateway.db"),
    key = join(dir, "providers.key");
  let store = new Store(path);
  try {
    const provider = store.providers.create({
      name: "Test",
      auth: { mode: "bearer" },
      baseUrl: "https://example.test/v1",
      headers: [{ name: "Proxy-Token", value: "private-proxy" }],
    });
    const { providerId } = provider;
    const a = store.providers.createKey(providerId, { name: "Work", secret: "private-work" });
    const b = store.providers.createKey(providerId, {
      name: "Personal",
      secret: "private-personal",
    });
    const selection = { providerId, keyId: a.keyId, model: "test" };
    const original = store.providers.resolve(selection);
    const telegram = store.bots.vault.seal("private-telegram", "legacy");
    expect(statSync(key).mode & 0o777).toBe(0o600);
    expect(readFileSync(key)).not.toEqual(readFileSync(join(dir, "telegram.key")));
    store.close();
    store = new Store(path);
    expect(store.bots.vault.open(telegram, "legacy")).toBe("private-telegram");
    expect(store.providers.resolve(selection)).toEqual(original);
    expect(store.providers.editKey(providerId, a.keyId, { secret: "private-rotated" })).toEqual(a);
    expect(store.providers.resolve(selection)).toMatchObject({
      key: "private-rotated",
      headers: [{ value: "private-proxy" }],
    });
    expect(store.providers.resolve(selection).version).not.toBe(original.version);
    expect(store.providers.resolve({ ...selection, keyId: b.keyId }).key).toBe("private-personal");
    expect(
      readFileSync(path, "utf8") +
        JSON.stringify([store.providers.list(), store.providers.keys(providerId)]),
    ).not.toMatch(/private-/);
    renameSync(key, key + ".backup");
    expect(() => store.providers.resolve(selection)).toThrow("providers.key");
    expect(() =>
      store.providers.createKey(providerId, { name: "other", secret: "private-other" }),
    ).toThrow("providers.key");
    expect(store.providers.keys(providerId)).toEqual([a, b]);
    renameSync(key + ".backup", key);
    expect(store.providers.resolve(selection).key).toBe("private-rotated");
    const db = new DatabaseSync(path);
    db.prepare(
      "UPDATE providerKeys SET secret=(SELECT secret FROM providerKeys WHERE keyId=?) WHERE keyId=?",
    ).run(a.keyId, b.keyId);
    db.close();
    expect(() => store.providers.resolve({ ...selection, keyId: b.keyId })).toThrow(
      "providers.key",
    );
    expect(store.providers.resolve(selection).key).toBe("private-rotated");
  } finally {
    store.close();
    rmSync(dir, { recursive: true });
  }
});
