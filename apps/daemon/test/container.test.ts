import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import { test, vi, expect } from "vite-plus/test";
import { gateway, proxy } from "../../gateway/test/fixture";

const exec = promisify(execFile);

// Opt in with an existing Node 24+ Linux image containing the standard node account.
const image = process.env.DAEMON_TEST_IMAGE;
test.runIf(image)(
  "PID 1 reconnects and a replacement container reuses the private volume",
  async () => {
    const g = await gateway();
    const p = await proxy(g);
    const url = p.url.replace("127.0.0.1", "host.docker.internal");
    const daemonId = g.store.create("Container");
    const token = g.store.issue(daemonId);
    const redeem = vi.spyOn(g.store, "redeem");
    const volume = "daemon-test-" + crypto.randomUUID();
    const mount = "/home/node/.agent-gateway";
    const archive = join(g.tls.dir, "daemon.tgz");
    await exec("pnpm", ["--filter", "@agent-gateway/daemon", "pack", "--out", archive]);
    await exec("tar", ["-xzf", archive, "-C", g.tls.dir]);
    const docker = async (...args: string[]) => {
      try {
        const { stdout, stderr } = await exec("docker", args);
        return (stdout + stderr).trim();
      } catch {
        throw Error("Docker " + args[0] + " failed");
      }
    };
    await docker("volume", "create", volume);
    try {
      await docker(
        "run",
        "--rm",
        "-v",
        volume + ":" + mount,
        image!,
        "sh",
        "-ec",
        "chown node:node " + mount + " && chmod 700 " + mount,
      );
      let original: string | undefined;
      for (const flags of [
        [
          "--url",
          url,
          "--token",
          token,
          "--header",
          "Authorization: Bearer privateValue",
          "--header",
          "X-Access: private:token",
        ],
        [],
      ]) {
        const name = "instance-" + crypto.randomUUID();
        await docker(
          "create",
          "--name",
          name,
          "-v",
          volume + ":" + mount,
          "--user",
          "node",
          "--env",
          "NODE_EXTRA_CA_CERTS=/tmp/cert.pem",
          "--entrypoint",
          "/usr/local/bin/node",
          image!,
          "/tmp/daemon.mjs",
          "run",
          ...flags,
        );
        try {
          await docker("cp", join(g.tls.dir, "package/dist/index.mjs"), name + ":/tmp/daemon.mjs");
          await docker("cp", g.tls.pem, name + ":/tmp/cert.pem");
          await docker("start", name);
          const info = await docker(
            "inspect",
            "--format",
            "{{.Config.OpenStdin}} {{.Config.Tty}}",
            name,
          );
          expect(info).toBe("false false");
          const online = () =>
            vi.waitFor(() => expect(g.sessions.online(daemonId)).toBe(true), { timeout: 10000 });
          try {
            await online();
          } catch {
            throw Error(await docker("logs", name));
          }
          expect(
            await docker(
              "exec",
              name,
              "sh",
              "-c",
              "grep -aq /tmp/daemon.mjs /proc/1/cmdline && awk '/^Uid:/{print $2}' /proc/1/status",
            ),
          ).toBe("1000");
          const config = await docker("exec", name, "cat", mount + "/config.json");
          expect(JSON.parse(config).daemonId).toBe(daemonId);
          original ??= config;
          expect(original === config).toBe(true);
          p.drop();
          await vi.waitFor(() => expect(g.sessions.online(daemonId)).toBe(false));
          await online();
          await docker("kill", "--signal", "SIGTERM", name);
          expect(await docker("wait", name)).toBe("0");
          await vi.waitFor(() => expect(g.sessions.online(daemonId)).toBe(false));
          const logs = await docker("logs", name);
          expect(logs.split(daemonId + " online").length).toBeGreaterThanOrEqual(3);
          expect(logs).toContain("disconnected");
          for (const value of [token, JSON.parse(config).key, "privateValue", "private:token"])
            expect(logs.includes(value)).toBe(false);
        } finally {
          await docker("rm", "-f", name);
        }
      }
      expect(redeem).toHaveBeenCalledTimes(1);
      expect(p.headers.length).toBeGreaterThanOrEqual(5);
      expect(
        p.headers.every(
          (h) => h.authorization === "Bearer privateValue" && h["x-access"] === "private:token",
        ),
      ).toBe(true);
    } finally {
      await docker("volume", "rm", volume);
    }
  },
  90000,
);
