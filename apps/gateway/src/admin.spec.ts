import { expect, test, vi } from "vite-plus/test";
import { Daemons } from "./daemons";
import { operate } from "./admin";
import { Store } from "./store";

vi.mock("./store");
const manifest = vi.hoisted(() => ({ version: "0.2.3" }));
vi.mock("../package.json", () => manifest);

const daemonId = crypto.randomUUID();
const name = "Build Mac";
const url = "wss://gateway.example.com/ws?quote='&a=$HOME";

function registry(firstRegistration: number | null = null) {
  const store = vi.mocked(new Store(":memory:"));
  store.create.mockReturnValue({ daemonId, token: "one-time-token", expires: 123 });
  store.record.mockReturnValue({ daemonId, name, firstRegistration });
  store.issue.mockReturnValue("one-time-token");
  return store;
}

for (const version of ["0.2.3", "0.2.4-canary.42"]) {
  for (const action of ["create", "reconnect"]) {
    test.each(["run", "setup"])(
      `${action} pins ${version} for %s and quotes only the URL and token`,
      (mode) => {
        manifest.version = version;
        const create = action === "create";
        const store = registry(create ? null : 123);
        const output = operate(new Daemons(store, url, () => undefined), [
          action,
          create ? name : daemonId,
          mode,
        ]);
        expect(output.split("\n")).toEqual([
          JSON.stringify({ daemonId, name, state: create ? "pending" : "offline" }),
          `npx -y @skwinnik/agent-gateway-daemon@${version} ${mode} --url 'wss://gateway.example.com/ws?quote='\\''&a=$HOME' --token 'one-time-token'`,
        ]);
        expect(output).not.toMatch(/dk_|--header|--key/);
        expect(store.create.mock.calls).toEqual(create ? [[name]] : []);
        expect(store.issue.mock.calls).toEqual(create ? [] : [[daemonId]]);
      },
    );
  }
}

test.each([
  { registered: null, online: false, state: "pending" },
  { registered: 123, online: false, state: "offline" },
  { registered: 123, online: true, state: "online" },
])("status reports $state without issuing credentials", ({ registered, online, state }) => {
  const store = registry(registered);
  const info = operate(
    new Daemons(store, url, () => (online ? { os: "linux", version: "1" } : undefined)),
    ["status", daemonId],
  );
  expect(JSON.parse(info)).toEqual({ daemonId, name, state });
  expect(store.issue.mock.calls).toHaveLength(0);
});

test("invalid arguments fail before changing the registry", () => {
  const store = registry();
  for (const args of [
    ["create", " ", "run"],
    ["create", "a".repeat(129), "setup"],
    ["create", "abc\u0080", "run"],
    ["reconnect", daemonId, "bad"],
    ["create", name, "install"],
    ["reconnect", "bad", "setup"],
    ["revoke", daemonId, "run"],
  ])
    expect(() => operate(new Daemons(store, url, () => undefined), args)).toThrow();
  expect(store.create.mock.calls).toHaveLength(0);
  expect(store.issue.mock.calls).toHaveLength(0);
  expect(store.revoke.mock.calls).toHaveLength(0);
});

test("revoke reports the resulting status without issuing a command", () => {
  const store = registry(123);
  const output = operate(new Daemons(store, url, () => undefined), ["revoke", daemonId]);
  expect(JSON.parse(output)).toEqual({ daemonId, name, state: "offline" });
  expect(store.revoke.mock.calls).toEqual([[daemonId]]);
  expect(store.issue.mock.calls).toHaveLength(0);
});
