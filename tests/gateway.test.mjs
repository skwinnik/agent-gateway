import { test, expect } from "vite-plus/test";
import { rmSync } from "node:fs";
import { fixture, launch, stop } from "./source-fixture.mjs";
import { gatewayServingTests } from "./fixtures/gateway-serving.mjs";

gatewayServingTests("a".repeat(40));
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
