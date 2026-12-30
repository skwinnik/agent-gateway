import { expect, test, vi } from "vite-plus/test";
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
  store.create.mockReturnValue(daemonId);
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
        const output = operate(store, url, () => false, [action, create ? name : daemonId, mode]);
        expect(output.split("\n")).toEqual([
          JSON.stringify({ daemonId, name, state: create ? "pending" : "offline" }),
          `npx -y @skwinnik/agent-gateway-daemon@${version} ${mode} --url 'wss://gateway.example.com/ws?quote='\\''&a=$HOME' --token 'one-time-token'`,
        ]);
        expect(output).not.toMatch(/dk_|--header|--key/);
        expect(store.create.mock.calls).toEqual(create ? [[name]] : []);
        expect(store.issue.mock.calls).toEqual([[daemonId]]);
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
