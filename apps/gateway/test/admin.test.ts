import { chmodSync, mkdtempSync, statSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, expect } from "vite-plus/test";
import { administer, command, operate } from "../src/admin";
import { Store } from "../src/store";

test("linked public examples match both generated commands", () => {
  const store = new Store(":memory:");
  expect(readFileSync("public-docs/overview.md", "utf8")).toContain("(daemon-setup.md)");
  const guide = readFileSync("public-docs/daemon-setup.md", "utf8");
  for (const mode of ["run", "setup"]) {
    const output = operate(store, "wss://gateway.example.com/daemon/ws", () => false, [
      "create",
      "Build Mac",
      mode,
    ]);
    expect(guide).toContain(output.split("\n")[1].replace(/st_[a-zA-Z0-9_-]+/, "<setup-token>"));
  }
  store.close();
});

test("private operator commands preserve the URL and identity, quote shell input and show each secret once", async () => {
  const dir = mkdtempSync(join(tmpdir(), "gw-"));
  const url = "wss://gateway.example.com/custom/daemon/ws?quote='&a=$HOME";
  let gateway = await administer(dir, url, () => false);
  try {
    expect(statSync(join(dir, "admin.sock")).mode & 0o777).toBe(0o600);
    expect(statSync(join(dir, "admin.sock")).uid).toBe(process.getuid?.());
    chmodSync(dir, 0o755);
    await expect(command(dir, ["create", "Build", "run"])).rejects.toThrow("Private");
    chmodSync(dir, 0o700);
    const [info, run] = (await command(dir, ["create", "Build Mac", "run"])).split("\n");
    const { daemonId } = JSON.parse(info);
    expect(JSON.parse(info)).toEqual({ daemonId, name: "Build Mac", state: "pending" });
    expect(run).toContain(
      "npx -y @agent-gateway/daemon run --url 'wss://gateway.example.com/custom/daemon/ws?quote='\\''&a=$HOME' --token 'st_",
    );
    expect(await command(dir, ["status", daemonId])).toBe(info);
    const [again, setup] = (await command(dir, ["reconnect", daemonId, "setup"])).split("\n");
    expect(again).toBe(info);
    expect(setup).toContain("daemon setup --url");
    expect(setup.split("--token ")[1]).not.toBe(run.split("--token ")[1]);
    const secret = gateway.store.redeem(setup.split("'").at(-2)!);
    gateway.close();
    gateway = await administer(dir, url, () => false);
    expect(await command(dir, ["status", daemonId])).toBe(info);
    expect(await command(dir, ["revoke", daemonId])).toBe(info);
    expect(() => gateway.store.authenticate(secret)).toThrow("rejectedKey");
  } finally {
    gateway.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
