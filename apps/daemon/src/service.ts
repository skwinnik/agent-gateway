import { distribution } from "./stage";
import { existsSync, rmSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { daemonId } from "@agent-gateway/protocol";
import { Diagnostic } from "./connection";
import { writePrivate, type Host } from "./local";
import { execute, systemPath, type Execute } from "./system";

export type Manager = {
  installed: () => boolean;
  running: () => boolean;
  install: (installation: string) => void;
  start: () => void;
  stop: () => void | Promise<void>;
  remove: () => void;
};

function privileged(run: Execute, file: string, args: string[], input?: string) {
  if (!run("/usr/bin/sudo", ["-n", file, ...args], input))
    throw new Diagnostic("System service operation failed. Check permissions and retry.");
}

export function validateInstallationId(installation: string) {
  if (!daemonId.safeParse(installation).success) throw new Diagnostic("Invalid installation ID.");
}

function argumentsFor(host: Host, node: string, installation: string) {
  if (!isAbsolute(node) || /\p{Cc}/u.test(node))
    throw new Diagnostic("Invalid service runtime path.");
  validateInstallationId(installation);
  return [node, join(distribution(host, installation), "index.mjs"), "service", installation];
}

function xml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

export function launchd(host: Host, run: Execute = execute, node = process.execPath): Manager {
  const label = "com.agent-gateway.daemon";
  const path = join(host.launchAgents, label + ".plist");
  const domain = "gui/" + host.uid;
  const target = domain + "/" + label;
  const launchctl = "/bin/launchctl";
  const loaded = () => run(launchctl, ["print", target]);
  function control(...args: string[]) {
    if (!run(launchctl, args))
      throw new Diagnostic(
        "LaunchAgent operation failed. Check the macOS desktop session and local status.",
      );
  }
  return {
    installed: () => existsSync(path),
    running: loaded,
    install(installation) {
      const args = argumentsFor(host, node, installation)
        .map((arg) => "<string>" + xml(arg) + "</string>")
        .join("\n");
      const plist = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key><array>${args}</array>
  <key>WorkingDirectory</key><string>${xml(host.home)}</string>
  <key>EnvironmentVariables</key><dict>
    <key>HOME</key><string>${xml(host.home)}</string>
    <key>PATH</key><string>${systemPath}</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
</dict>
</plist>
`;
      writePrivate(path, plist);
    },
    start() {
      control("enable", target);
      control("bootstrap", domain, path);
    },
    async stop() {
      control("bootout", target);
      // bootout may return while launchd still holds the label for the exiting process.
      const deadline = Date.now() + 5000;
      while (loaded()) {
        if (Date.now() >= deadline)
          throw new Diagnostic("LaunchAgent is still stopping. Check status and retry.");
        await delay(50);
      }
    },
    remove() {
      rmSync(path, { force: true });
    },
  };
}

function quoted(value: string) {
  return '"' + value.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("%", "%%") + '"';
}

export function systemd(host: Host, run: Execute = execute, node = process.execPath): Manager {
  const unit = "agent-gateway-daemon@" + host.uid + ".service";
  const path = "/etc/systemd/system/" + unit;
  const systemctl = "/usr/bin/systemctl";
  const control = (...args: string[]) => privileged(run, systemctl, args);
  return {
    installed: () => existsSync(path),
    running: () => run(systemctl, ["is-active", "--quiet", unit]),
    install(installation) {
      const command = argumentsFor(host, node, installation)
        .map((arg) => quoted(arg).replaceAll("$", () => "$$"))
        .join(" ");
      const definition = `[Unit]
Description=Agent Gateway daemon for UID ${host.uid}
After=network.target

[Service]
Type=simple
User=${host.name}
WorkingDirectory=${host.home.replaceAll("%", "%%")}
Environment=${quoted("HOME=" + host.home)} ${quoted("PATH=" + systemPath)}
ExecStart=${command}
Restart=on-failure
RestartSec=5s

[Install]
WantedBy=multi-user.target
`;
      privileged(run, "/usr/bin/tee", [path], definition);
      privileged(run, "/usr/bin/chown", ["root:root", path]);
      privileged(run, "/usr/bin/chmod", ["0644", path]);
      control("daemon-reload");
      control("enable", unit);
    },
    start() {
      control("start", unit);
    },
    stop() {
      control("stop", unit);
    },
    remove() {
      control("disable", unit);
      privileged(run, "/usr/bin/rm", ["-f", path]);
      control("daemon-reload");
    },
  };
}

export function manager(host: Host) {
  return host.platform === "darwin" ? launchd(host) : systemd(host);
}
