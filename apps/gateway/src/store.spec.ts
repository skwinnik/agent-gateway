import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { Store } from "./store";

let dir: string;
let path: string;
let now: number;
let store: Store;
let db: DatabaseSync;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "gateway-"));
  path = join(dir, "test.db");
  now = 1234;
  store = new Store(path, () => now);
  db = new DatabaseSync(path);
});

afterEach(() => {
  store.close();
  db.close();
  rmSync(dir, { recursive: true });
});

test("a failed initial token write rolls back the entire insert", () => {
  db.exec(`CREATE TRIGGER reject_token AFTER INSERT ON daemons WHEN NEW.tokenDigest IS NOT NULL
    BEGIN SELECT RAISE(ABORT, 'rejected'); END`);
  expect(() => store.create("Build")).toThrow("rejected");
  expect(db.prepare("SELECT * FROM daemons").all()).toEqual([]);
});

test("only digests persist, and redemption is single-use even after reopening", () => {
  const { daemonId, token, expires } = store.create("Build");
  expect(expires).toBe(now + 900_000);
  expect(token).toMatch(/^st_[A-Za-z0-9_-]{43}$/);
  expect(db.prepare("SELECT tokenDigest, expires FROM daemons").get()).toEqual({
    tokenDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
    expires,
  });
  expect(readFileSync(path).includes(token)).toBe(false);
  now = expires - 1;
  expect(() => store.redeem(token, crypto.randomUUID())).toThrow("identityMismatch");
  const credentials = store.redeem(token, daemonId);
  expect(credentials.key).toMatch(/^dk_[A-Za-z0-9_-]{43}$/);
  store.close();
  store = new Store(path, () => now);
  expect(store.authenticate(credentials)).toEqual({ daemonId, generation: 1 });
  expect(() => store.redeem(token)).toThrow("invalidToken");
  expect(readFileSync(path).includes(credentials.key)).toBe(false);
});

test("a token is invalid at exactly fifteen minutes", () => {
  const { token } = store.create("Build");
  now += 900_000;
  expect(() => store.redeem(token)).toThrow("invalidToken");
});

test("replacement invalidates stale generations after commit and revoke rejects the new key", () => {
  const { token, daemonId } = store.create("Build");
  const identity = store.authenticate(store.redeem(token));
  const invalidate = vi.fn();
  store.onInvalidate = invalidate;
  const replacement = store.issue(daemonId);
  expect(invalidate).not.toHaveBeenCalled();
  invalidate.mockImplementationOnce(() => {
    expect(db.prepare("SELECT generation FROM daemons").get()).toEqual({ generation: 2 });
  });
  const credentials = store.redeem(replacement);
  expect(() => store.register(identity)).toThrow("rejectedKey");
  expect(() => store.revoke(crypto.randomUUID())).toThrow("identityMismatch");
  expect(invalidate).toHaveBeenCalledExactlyOnceWith(daemonId, "credentials");
  store.revoke(daemonId);
  expect(invalidate).toHaveBeenCalledTimes(2);
  expect(() => store.authenticate(credentials)).toThrow("rejectedKey");
});

test("deletion permanently removes the identity, key and outstanding token", () => {
  const { daemonId, token } = store.create("Build");
  const credentials = store.redeem(token);
  const identity = store.authenticate(credentials);
  store.register(identity);
  const replacement = store.issue(daemonId);
  const retained = store.create("Build");
  store.revoke(retained.daemonId);
  store.delete(daemonId);
  expect(() => store.register(identity)).toThrow("rejectedKey");
  store.close();
  store = new Store(path, () => now);
  expect(() => store.record(daemonId)).toThrow("identityMismatch");
  expect(() => store.issue(daemonId)).toThrow("identityMismatch");
  expect(() => store.authenticate(credentials)).toThrow("rejectedKey");
  expect(() => store.redeem(replacement)).toThrow("invalidToken");
  expect(store.redeem(store.issue(retained.daemonId)).daemonId).toBe(retained.daemonId);
  expect(store.create("Build").daemonId).not.toBe(daemonId);
});

test("a failed delete preserves the record, key and replacement token", () => {
  const { daemonId, token } = store.create("Build");
  const credentials = store.redeem(token);
  const replacement = store.issue(daemonId);
  const invalidate = vi.fn();
  store.onInvalidate = invalidate;
  db.exec(`CREATE TRIGGER reject_delete AFTER DELETE ON daemons
    BEGIN SELECT RAISE(ABORT, 'delete failed'); END`);
  expect(() => store.delete(daemonId)).toThrow("delete failed");
  expect(invalidate).not.toHaveBeenCalled();
  expect(store.record(daemonId).name).toBe("Build");
  expect(store.authenticate(credentials).daemonId).toBe(daemonId);
  expect(store.redeem(replacement).daemonId).toBe(daemonId);
});
