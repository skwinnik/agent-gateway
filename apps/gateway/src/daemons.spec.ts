import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vite-plus/test";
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
