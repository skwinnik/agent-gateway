import { afterEach, expect, test } from "vite-plus/test";
import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runObservationProcess } from "./observation-process.ts";
const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));
function options(mode: string, deadlineMs = 3000) {
  const root = mkdtempSync(join(tmpdir(), "observation-process-control-"));
  roots.push(root);
  return {
    command: process.execPath,
    args: [resolve("devops/observation-process-fixture.ts"), mode, join(root, "orphan")],
    cwd: root,
    environment: {},
    log: join(root, "command.log"),
    deadlineMs,
  };
}
test("runs readable Node modules with a private bounded log and explicit environment", async () => {
  const input = options("success");
  await runObservationProcess(input);
  expect(readFileSync(input.log, "utf8")).toBe("control passed\n");
});
test.each(["failure", "flood", "timeout", "orphan"])(
  "rejects or cleans %s under a hard process-group deadline",
  async (mode) => {
    const input = options(mode, 250);
    const start = performance.now();
    await expect(runObservationProcess(input)).rejects.toThrow();
    expect(performance.now() - start).toBeLessThan(4000);
    if (mode === "orphan") {
      await new Promise((resolve) => setTimeout(resolve, 900));
      expect(existsSync(join(input.cwd, "orphan"))).toBe(false);
    }
  },
);
