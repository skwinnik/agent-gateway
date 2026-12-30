import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, expect, onTestFinished } from "vite-plus/test";
import { Store } from "../src/store";

function database() {
  const dir = mkdtempSync(join(tmpdir(), "gateway-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "records.db");
}

test("identity, first registration and revocation persist without plaintext credentials", () => {
  const path = database();
  let store = new Store(path, () => 123);
  const daemonId = store.create("Build Mac");
  const token = store.issue(daemonId);
  expect(readFileSync(path).includes(token)).toBe(false);
  const { key } = store.redeem(token);
  const identity = store.authenticate({ daemonId, key });
  store.register(identity);
  store.close();
  expect(readFileSync(path).includes(key)).toBe(false);
  store = new Store(path);
  store.register(identity);
  expect(store.record(daemonId)).toEqual({ daemonId, name: "Build Mac", firstRegistration: 123 });
  store.revoke(daemonId);
  store.close();
  store = new Store(path);
  expect(() => store.authenticate({ daemonId, key })).toThrow("rejectedKey");
  expect(() => store.register(identity)).toThrow("rejectedKey");
  expect(store.record(daemonId).firstRegistration).toBe(123);
  store.close();
});

test("expiry, supersession, expected identity and rotation preserve the right keys", () => {
  let now = 0;
  const store = new Store(database(), () => now);
  const id = store.create("first");
  const other = store.create("second");
  const original = store.redeem(store.issue(id));
  const second = store.redeem(store.issue(other));
  const expired = store.issue(id);
  now += 900_000;
  expect(() => store.redeem(expired)).toThrow("invalidToken");
  const old = store.issue(id);
  const replacement = store.issue(id);
  expect(() => store.redeem(old)).toThrow("invalidToken");
  expect(() => store.redeem(replacement, other)).toThrow("identityMismatch");
  const stale = store.authenticate(original);
  const current = store.redeem(replacement, id);
  expect(() => store.authenticate(original)).toThrow("rejectedKey");
  expect(() => store.register(stale)).toThrow("rejectedKey");
  expect(store.authenticate(current).generation).toBe(stale.generation + 1);
  expect(store.authenticate(second).daemonId).toBe(other);
  const pending = store.issue(id);
  store.revoke(id);
  expect(() => store.redeem(pending)).toThrow("invalidToken");
  expect(() => store.authenticate(current)).toThrow("rejectedKey");
  store.close();
});

test("two exchanges on independent connections have one winner and replay fails after restart", async () => {
  const path = database();
  const stores = [new Store(path), new Store(path)];
  const token = stores[0].issue(stores[0].create("Build"));
  const results = await Promise.allSettled(stores.map(async (store) => store.redeem(token)));
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  for (const store of stores) store.close();
  const reopened = new Store(path);
  expect(() => reopened.redeem(token)).toThrow("invalidToken");
  reopened.close();
});
