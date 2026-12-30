import { execFileSync } from "node:child_process";
import { test, expect, vi } from "vite-plus/test";
import { mkdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { account } from "../src/local";
import { control } from "../src/control";
import { home } from "./home";
import { launchd, systemd } from "../src/service";
import type { Execute } from "../src/system";

const installation = crypto.randomUUID();
const user = { uid: 501, username: "builder", homedir: "/home/Builder & <User>" };
function macHost() {
  const userHome = join(home().home, "Builder & <User>");
  const host = account({ ...user, uid: process.getuid!(), homedir: userHome }, "darwin");
  mkdirSync(host.launchAgents, { recursive: true });
  return host;
}

test("launchd uses the installing user's GUI domain, plist and escaped absolute paths", async () => {
  const run = vi.fn<Execute>(() => true);
  const host = macHost();
  const mac = launchd(host, run, "/opt/Node & Tools/bin/node");
  const path = join(host.home, "Library/LaunchAgents/com.agent-gateway.daemon.plist");
  const domain = "gui/" + host.uid;
  const target = domain + "/com.agent-gateway.daemon";
  mac.install(installation);
  expect(mac.installed()).toBe(true);
  expect(statSync(path).uid).toBe(host.uid);
  expect(statSync(path).mode & 0o777).toBe(0o600);
  const plist = readFileSync(path, "utf8");
  if (process.platform === "darwin") execFileSync("/usr/bin/plutil", ["-lint", path]);
  expect(plist).not.toContain("UserName");
  expect(plist).toContain("Builder &amp; &lt;User&gt;/.agent-gateway/bin/daemon.mjs");
  expect(plist).toContain("/opt/Node &amp; Tools/bin/node");
  for (const key of ["RunAtLoad", "KeepAlive"])
    expect(plist).toContain("<key>" + key + "</key><true/>");
  mac.start();
  expect(mac.running()).toBe(true);
  run.mockReturnValueOnce(true).mockReturnValueOnce(true).mockReturnValueOnce(false);
  await mac.stop();
  mac.remove();
  expect(mac.installed()).toBe(false);
  expect(run.mock.calls).toEqual([
    ["/bin/launchctl", ["enable", target]],
    ["/bin/launchctl", ["bootstrap", domain, path]],
    ["/bin/launchctl", ["print", target]],
    ["/bin/launchctl", ["bootout", target]],
    ["/bin/launchctl", ["print", target]],
    ["/bin/launchctl", ["print", target]],
  ]);
});

test("removal works after logout and leaves other accounts alone", async () => {
  const user = macHost();
  const other = macHost();
  const run = vi.fn<Execute>(() => false);
  const current = launchd(user, run);
  const second = launchd({ ...other, uid: user.uid + 1 }, run);
  current.install(installation);
  second.install(crypto.randomUUID());
  const check = vi.fn(() => {
    throw Error("no GUI session");
  });
  await control(user, "uninstall", current, check);
  expect(check).not.toHaveBeenCalled();
  expect(current.installed()).toBe(false);
  expect(second.installed()).toBe(true);
  expect(second.running()).toBe(false);
  expect(run.mock.calls).toEqual(
    [user.uid, user.uid + 1].map((uid) => [
      "/bin/launchctl",
      ["print", "gui/" + uid + "/com.agent-gateway.daemon"],
    ]),
  );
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
  expect(definition).toContain('ExecStart="/opt/Node %%i $$HOME \\"bin\\"/node"');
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

test.each([launchd, systemd])(
  "service operations never copy secrets into arguments or definitions",
  async (adapter) => {
    const run = vi.fn<Execute>((_, args) => args[0] !== "print");
    const host = {
      ...macHost(),
      token: "secretToken",
      key: "secretKey",
      headers: ["Authorization: secretHeader"],
    };
    const service = adapter(host, run);
    service.install(installation);
    service.start();
    await service.stop();
    const definition =
      adapter === launchd
        ? readFileSync(join(host.launchAgents, "com.agent-gateway.daemon.plist"), "utf8")
        : "";
    expect(definition + JSON.stringify(run.mock.calls)).not.toMatch(
      /secret|Authorization|--header|--token|wss:/,
    );
  },
);
