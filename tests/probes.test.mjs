import { test, expect } from "vite-plus/test";

test("shared probe contract has exact paths and health body", async () => {
  const probes = await import("../packages/gateway-probes/src/index.mjs");
  expect(probes.HEALTH_PATH).toBe("/healthz");
  expect(probes.REVISION_PATH).toBe("/revision");
  expect(probes.HEALTH_BODY).toBe("ok");
});
test("revision validation is exact and type strict", async () => {
  const { isRevision } = await import("../packages/gateway-probes/src/index.mjs");
  expect(isRevision("0123456789abcdef".repeat(2) + "01234567")).toBe(true);
  for (const value of [
    null,
    true,
    1,
    [],
    {},
    "",
    "a".repeat(39),
    "a".repeat(41),
    "A".repeat(40),
    "a".repeat(40) + "\n",
    "\ufeff" + "a".repeat(40),
  ]) {
    expect(isRevision(value)).toBe(false);
  }
});
