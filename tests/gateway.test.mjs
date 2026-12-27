import { test, expect } from "vite-plus/test";
import { rmSync } from "node:fs";
import { fixture, launch, ready, stop } from "./source-fixture.mjs";

const revision = "a".repeat(40);
test.each(["SIGTERM", "SIGINT"])("gateway exact contract and clean %s", async (signal) => {
  const { dir, entry } = fixture("gateway", revision);
  const process = launch(entry, [], { PORT: "9090", GATEWAY_REVISION: "b".repeat(40) });
  try {
    await ready(process);
    for (const [path, body] of [
      ["/healthz", "ok"],
      ["/revision", revision],
    ]) {
      const response = await fetch(`http://127.0.0.1:8080${path}`);
      expect(response.status).toBe(200);
      expect(await response.text()).toBe(body);
    }
    for (const [path, method] of [
      ["/missing", "GET"],
      ["/", "GET"],
      ["/healthz/", "GET"],
      ["/healthz?x=1", "GET"],
      ["/revision?", "GET"],
      ["/HEALTHZ", "GET"],
      ["/healthz", "POST"],
      ["/revision", "HEAD"],
      ["/healthz", "OPTIONS"],
    ]) {
      expect((await fetch(`http://127.0.0.1:8080${path}`, { method })).status).toBe(404);
    }
    process.child.kill(signal);
    expect(await process.done).toMatchObject({ code: 0, signal: null });
  } finally {
    await stop(process);
    rmSync(dir, { recursive: true, force: true });
  }
});
test.each([
  "",
  "abc",
  "A".repeat(40),
  "a".repeat(39),
  "a".repeat(41),
  "a".repeat(40) + "\n",
  null,
  1,
])("invalid baked revision fails before listening: %j", async (revision) => {
  const { dir, entry } = fixture("gateway", revision);
  const process = launch(entry);
  try {
    const result = await process.done;
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("Invalid baked revision");
  } finally {
    await stop(process);
    rmSync(dir, { recursive: true, force: true });
  }
});
