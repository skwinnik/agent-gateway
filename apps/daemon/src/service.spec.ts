import { rmSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, expect, test, vi } from "vite-plus/test";
import { account, writePrivate } from "./local";
import { launchd, systemd } from "./service";
import type { Execute } from "./system";

vi.mock("node:fs", () => ({ rmSync: vi.fn() }));
vi.mock("./local", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./local")>()),
  writePrivate: vi.fn(),
}));

beforeEach(() => {
  vi.clearAllMocks();
});

const installation = crypto.randomUUID();
const user = { uid: 501, username: "builder", homedir: "/home/Builder & <User>" };

test("launchd writes escaped arguments to the user's LaunchAgent plist", () => {
  const host = account(user, "darwin");
  launchd(host, vi.fn(), "/opt/Node & Tools/bin/node").install(installation);
  const [path, plist] = vi.mocked(writePrivate).mock.calls[0];
  expect(path).toBe(join(user.homedir, "Library/LaunchAgents/com.agent-gateway.daemon.plist"));
  expect(plist).not.toContain("UserName");
  expect(plist)
    .toContain(`<key>ProgramArguments</key><array><string>/opt/Node &amp; Tools/bin/node</string>
<string>/home/Builder &amp; &lt;User&gt;/.agent-gateway/bin/releases/${installation}/index.mjs</string>
<string>service</string>
<string>${installation}</string></array>`);
  for (const key of ["RunAtLoad", "KeepAlive"])
    expect(plist).toContain("<key>" + key + "</key><true/>");
});

test("launchd controls only the installing user's GUI domain without elevation", async () => {
  const run = vi.fn<Execute>((_, args) => args[0] !== "print");
  const host = account(user, "darwin");
  const mac = launchd(host, run);
  const path = join(host.launchAgents, "com.agent-gateway.daemon.plist");
  const target = "gui/501/com.agent-gateway.daemon";
  mac.start();
  await mac.stop();
  mac.remove();
  expect(rmSync).toHaveBeenCalledWith(path, { force: true });
  expect(run.mock.calls).toEqual([
    ["/bin/launchctl", ["enable", target]],
    ["/bin/launchctl", ["bootstrap", "gui/501", path]],
    ["/bin/launchctl", ["bootout", target]],
    ["/bin/launchctl", ["print", target]],
  ]);
});

test("systemd runs at boot with a UID-scoped unit and restarts only after failure", async () => {
  const run = vi.fn<Execute>(() => true);
  const linux = systemd(account(user, "linux"), run, '/opt/Node %i $HOME "bin"/node');
  linux.install(installation);
  linux.start();
  await linux.stop();
  linux.remove();
  const unit = "agent-gateway-daemon@501.service";
  const path = "/etc/systemd/system/" + unit;
  expect(run.mock.calls[0][1]).toEqual(["-n", "/usr/bin/tee", path]);
  const definition = run.mock.calls[0][2]!;
  expect(definition).toContain("User=builder");
  expect(definition).toContain("WantedBy=multi-user.target");
  expect(definition).toContain("Restart=on-failure\nRestartSec=5s");
  expect(definition.split("\n")).toContain(
    `ExecStart="/opt/Node %%i $$HOME \\"bin\\"/node" "/home/Builder & <User>/.agent-gateway/bin/releases/${installation}/index.mjs" "service" "${installation}"`,
  );
  expect(run.mock.calls.map(([, args]) => args.slice(2))).toEqual([
    [path],
    ["root:root", path],
    ["0644", path],
    ["daemon-reload"],
    ["enable", unit],
    ["start", unit],
    ["stop", unit],
    ["disable", unit],
    ["-f", path],
    ["daemon-reload"],
  ]);
});

const adapters = [
  { platform: "darwin", adapter: launchd },
  { platform: "linux", adapter: systemd },
];

test.each(adapters)(
  "$platform rejects a non-v4 installation ID before writing a service definition",
  ({ platform, adapter }) => {
    const run = vi.fn<Execute>(() => true);
    const host = account(user, platform);
    const service = adapter(host, run);
    expect(() => service.install("123e4567-e89b-12d3-a456-426614174000")).toThrow(
      "Invalid installation ID",
    );
    expect(writePrivate).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  },
);

test.each(adapters)(
  "$platform service operations never copy secrets into arguments or definitions",
  async ({ platform, adapter }) => {
    const run = vi.fn<Execute>((_, args) => args[0] !== "print");
    const host = {
      ...account(user, platform),
      token: "secretToken",
      key: "secretKey",
      headers: ["Authorization: secretHeader"],
    };
    const service = adapter(host, run);
    service.install(installation);
    service.start();
    await service.stop();
    expect(JSON.stringify([vi.mocked(writePrivate).mock.calls, run.mock.calls])).not.toMatch(
      /secret|Authorization|--header|--token|wss:/,
    );
  },
);
