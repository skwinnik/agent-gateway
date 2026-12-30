import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, test } from "vite-plus/test";
import { operate } from "./admin";
import { Daemons, type Registration } from "./daemons";
import { Store } from "./store";

test("CLI and management reads follow registration, invalidation and restart", ({
  onTestFinished,
}) => {
  const dir = mkdtempSync(join(tmpdir(), "gateway-"));
  const path = join(dir, "test.db");
  let store = new Store(path);
  onTestFinished(() => {
    store.close();
    rmSync(dir, { recursive: true });
  });
  const url = "wss://example.org";
  let registration: Registration | undefined;
  let daemons = new Daemons(store, url, () => registration);
  const name = "Build";
  const { daemonId, token } = store.create(name);
  function check(state: string) {
    const info = { name, daemonId, state };
    const record = {
      ...info,
      os: registration?.os ?? null,
      version: registration?.version ?? null,
    };
    expect(daemons.list()).toEqual({ daemons: [record] });
    expect(daemons.detail(daemonId)).toEqual(record);
    expect(JSON.parse(operate(daemons, ["status", daemonId]))).toEqual(info);
  }
  const credentials = store.redeem(token);
  check("pending");
  store.register(store.authenticate(credentials));
  registration = { os: "darwin", version: "0.2.3" };
  check("online");
  store.close();
  store = new Store(path);
  registration = undefined;
  daemons = new Daemons(store, url, () => registration);
  check("offline");
  store.register(store.authenticate(credentials));
  registration = { os: "linux", version: "0.2.4" };
  check("online");
  store.onInvalidate = () => {
    registration = undefined;
  };
  daemons.revoke(daemonId);
  check("offline");
});

test.each(["pending", "online", "offline"])("delete only the selected %s daemon by ID", (state) => {
  const store = new Store(":memory:");
  onTestFinished(() => store.close());
  const { daemonId, token } = store.create("Build");
  const other = store.create("Build");
  const daemons = new Daemons(store, "wss://example.org", (id) =>
    id === daemonId && state === "online" ? { os: "linux", version: "1" } : undefined,
  );
  if (state !== "pending") store.register(store.authenticate(store.redeem(token)));
  expect(daemons.detail(daemonId).state).toBe(state);
  expect(() => daemons.delete("Build")).toThrow();
  daemons.delete(daemonId);
  expect(() => daemons.delete(daemonId)).toThrow("identityMismatch");
  expect(() => daemons.reconnect(daemonId, "run")).toThrow("identityMismatch");
  expect(daemons.list().daemons).toEqual([daemons.detail(other.daemonId)]);
  expect(() => store.redeem(token)).toThrow("invalidToken");
  expect(store.redeem(other.token).daemonId).toBe(other.daemonId);
});
