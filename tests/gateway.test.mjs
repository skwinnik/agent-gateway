import { test, expect } from "vite-plus/test";
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";

const source = new URL("../apps/gateway/src/index.mjs", import.meta.url);
const revision = "a".repeat(40);
function start(value, override = "b".repeat(40)) {
  const dir = mkdtempSync(join(tmpdir(), "gateway-test-"));
  const path = `${dir}/server.mjs`;
  writeFileSync(
    path,
    readFileSync(source, "utf8").replaceAll("__GATEWAY_REVISION__", JSON.stringify(value)),
  );
  const child = spawn(process.execPath, [path], {
    env: { PATH: "/usr/bin:/bin", GATEWAY_REVISION: override, PORT: "9090" },
    stdio: "pipe",
  });
  return { child, dir };
}
test("real process has fixed probes, ignores overrides, rejects other requests and terminates cleanly", async () => {
  const { child, dir } = start(revision);
  const exited = once(child, "exit");
  try {
    let ready = false;
    for (let attempt = 0; attempt < 100; attempt++) {
      try {
        if ((await fetch("http://127.0.0.1:8080/healthz")).status === 200) {
          ready = true;
          break;
        }
      } catch {}
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(ready).toBe(true);
    expect(await (await fetch("http://127.0.0.1:8080/healthz")).text()).toBe("ok");
    expect(await (await fetch("http://127.0.0.1:8080/revision")).text()).toBe(revision);
    for (const [path, method] of [
      ["/missing", "GET"],
      ["/healthz?x=1", "GET"],
      ["/healthz", "POST"],
    ]) {
      expect((await fetch(`http://127.0.0.1:8080${path}`, { method })).status).toBe(404);
    }
    child.kill("SIGTERM");
    expect((await exited)[0]).toBe(0);
  } finally {
    child.kill("SIGKILL");
    rmSync(dir, { recursive: true, force: true });
  }
});
test.each(["", "abc", "A".repeat(40), "a".repeat(39), null])(
  "invalid baked revision fails before listening: %s",
  async (value) => {
    const { child, dir } = start(value);
    try {
      expect((await once(child, "exit"))[0]).not.toBe(0);
    } finally {
      child.kill("SIGKILL");
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

test("interrupt terminates cleanly", async () => {
  const { child, dir } = start(revision);
  const exited = once(child, "exit");
  try {
    for (let attempt = 0; attempt < 100; attempt++) {
      try {
        await fetch("http://127.0.0.1:8080/healthz");
        break;
      } catch {}
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    child.kill("SIGINT");
    expect((await exited)[0]).toBe(0);
  } finally {
    child.kill("SIGKILL");
    rmSync(dir, { recursive: true, force: true });
  }
});
