import { expect, test } from "vite-plus/test";
import { listLabels } from "./list-labels";

test("numbers only duplicate names and skips labels that are already in use", () => {
  const labels = listLabels([
    ["92", "Build Mac"],
    ["43", "Build Mac (1)"],
    ["55", "Staging"],
    ["88", "Build Mac"],
  ]);
  expect([...labels.values()]).toEqual([
    "Build Mac (2)",
    "Build Mac (1)",
    "Staging",
    "Build Mac (3)",
  ]);
  expect(labels.get("88")).toBe("Build Mac (3)");
});
