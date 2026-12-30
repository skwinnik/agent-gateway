import { expect, test, vi } from "vite-plus/test";
import { operate } from "./admin";
import { Store } from "./store";

vi.mock("./store");

const daemonId = crypto.randomUUID();
const name = "Build Mac";
const url = "wss://gateway.example.com/ws?quote='&a=$HOME";

function registry(firstRegistration: number | null = null) {
  const store = vi.mocked(new Store(":memory:"));
  store.create.mockReturnValue(daemonId);
  store.record.mockReturnValue({ daemonId, name, firstRegistration });
  store.issue.mockReturnValue("one-time-token");
  return store;
}

test("create quotes shell arguments and returns a pending daemon", () => {
  const store = registry();
  const output = operate(store, url, () => false, ["create", name, "run"]);
  const [info, command] = output.split("\n");
  expect(JSON.parse(info)).toEqual({ daemonId, name, state: "pending" });
  expect(command).toBe(
    "npx -y @agent-gateway/daemon run --url 'wss://gateway.example.com/ws?quote='\\''&a=$HOME' --token 'one-time-token'",
  );
  expect(store.create.mock.calls).toEqual([[name]]);
  expect(store.issue.mock.calls).toEqual([[daemonId]]);
});

test("reconnect issues a setup command for the existing identity", () => {
  const store = registry();
  const output = operate(store, url, () => false, ["reconnect", daemonId, "setup"]);
  expect(store.create.mock.calls).toHaveLength(0);
  expect(store.issue.mock.calls).toEqual([[daemonId]]);
  expect(output).toContain("@agent-gateway/daemon setup --url");
});

test.each([
  { registered: null, online: false, state: "pending" },
  { registered: 123, online: false, state: "offline" },
  { registered: 123, online: true, state: "online" },
])("status reports $state without issuing credentials", ({ registered, online, state }) => {
  const store = registry(registered);
  const info = operate(store, url, () => online, ["status", daemonId]);
  expect(JSON.parse(info)).toEqual({ daemonId, name, state });
  expect(store.issue.mock.calls).toHaveLength(0);
});

test("invalid arguments fail before changing the registry", () => {
  const store = registry();
  for (const args of [
    ["create", " ", "run"],
    ["create", name, "install"],
    ["reconnect", "bad", "setup"],
    ["revoke", daemonId, "run"],
  ])
    expect(() => operate(store, url, () => false, args)).toThrow();
  expect(store.create.mock.calls).toHaveLength(0);
  expect(store.issue.mock.calls).toHaveLength(0);
  expect(store.revoke.mock.calls).toHaveLength(0);
});
