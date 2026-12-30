import { beforeEach, expect, test, vi } from "vite-plus/test";
import { Store } from "./store";

const db = vi.hoisted(() => ({ exec: vi.fn(), get: vi.fn(), run: vi.fn() }));
vi.mock("node:sqlite", () => ({
  DatabaseSync: class {
    exec = db.exec;
    prepare() {
      return db;
    }
  },
}));

const daemonId = crypto.randomUUID();
const now = 1234;
const store = new Store(":memory:", () => now);
const invalidate = vi.fn();
store.onInvalidate = invalidate;

beforeEach(() => {
  vi.resetAllMocks();
});

test("an issued token expires after 15 minutes and is stored as a digest", () => {
  db.run.mockReturnValue({ changes: 1 });
  const token = store.issue(daemonId);
  expect(token).toMatch(/^st_[A-Za-z0-9_-]{43}$/);
  expect(db.run).toHaveBeenCalledWith(
    expect.stringMatching(/^[a-f0-9]{64}$/),
    now + 15 * 60_000,
    daemonId,
  );
});

test("enrollment stores a key digest and invalidates old sessions after commit", () => {
  db.get.mockReturnValue({ daemonId });
  invalidate.mockImplementationOnce(() => {
    expect(db.exec).toHaveBeenLastCalledWith("COMMIT");
  });
  const credentials = store.redeem("token", daemonId);
  expect(credentials.daemonId).toBe(daemonId);
  expect(credentials.key).toMatch(/^dk_[A-Za-z0-9_-]{43}$/);
  expect(db.run).toHaveBeenCalledWith(expect.stringMatching(/^[a-f0-9]{64}$/), daemonId);
  expect(invalidate).toHaveBeenCalledWith(daemonId);
});

test.each([
  { row: undefined, reason: "invalidToken" },
  { row: { daemonId: crypto.randomUUID() }, reason: "identityMismatch" },
])("rolls back $reason without replacing the key", ({ row, reason }) => {
  db.get.mockReturnValue(row);
  expect(() => store.redeem("token", daemonId)).toThrow(reason);
  expect(db.exec).toHaveBeenLastCalledWith("ROLLBACK");
  expect(db.run).not.toHaveBeenCalled();
  expect(invalidate).not.toHaveBeenCalled();
});

test("a stale generation cannot register", () => {
  db.run.mockReturnValue({ changes: 0 });
  expect(() => store.register({ daemonId, generation: 3 })).toThrow("rejectedKey");
  expect(db.run).toHaveBeenCalledWith(now, daemonId, 3);
});

test("revocation invalidates sessions only for an existing daemon", () => {
  db.run.mockReturnValueOnce({ changes: 0 }).mockReturnValueOnce({ changes: 1 });
  expect(() => store.revoke(daemonId)).toThrow("identityMismatch");
  expect(invalidate).not.toHaveBeenCalled();
  store.revoke(daemonId);
  expect(invalidate).toHaveBeenCalledWith(daemonId);
});
