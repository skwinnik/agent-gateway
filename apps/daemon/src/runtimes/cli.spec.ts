import { join } from "node:path";
import { expect, vi, test } from "vite-plus/test";
import { writePrivate } from "../local";
import { testHost } from "./test-host";
import { readRuntimes } from "./store";
import { localCall } from "./socket";
import { commands } from "./cli";
import { contextRows } from "./wizard";
import { stripVTControlCharacters } from "node:util";

test("noninteractive list, single and mixed checks and removal before enrollment", async () => {
  const host = testHost();
  const print = vi.fn();
  const call = localCall(host, new AbortController().signal, print);
  writePrivate(
    host.runtimes,
    JSON.stringify({
      runtimes: {
        bad: { command: "/missing" },
        work: { command: process.execPath, args: [join(import.meta.dirname, "fixture.ts")] },
      },
    }),
  );
  await commands(call, ["list"], print);
  expect(print).toHaveBeenCalledWith("direct");
  expect(print).toHaveBeenCalledWith(expect.stringContaining("work configured"));
  await expect(commands(call, ["check"], print)).rejects.toThrow("checks failed");
  expect(print).toHaveBeenCalledWith(expect.stringContaining("bad launch_failed"));
  expect(print).toHaveBeenCalledWith(expect.stringContaining("work ACP v1 compatible"));
  await commands(localCall({ ...host }, new AbortController().signal, print), ["list"], print);
  expect(print).toHaveBeenCalledWith(
    expect.stringMatching(
      /bad configured\s+Command +\/missing\s+Last check +failed\s+Error +launch_failed/,
    ),
  );
  expect(print).toHaveBeenCalledWith(
    expect.stringMatching(/work configured\s+Command .+\s+Last check +passed/),
  );
  await commands(call, ["check", "work"], print);
  await commands(call, ["remove", "bad"], print);
  expect(Object.keys(readRuntimes(host).runtimes)).toEqual(["work"]);
});

test("wraps a long home directory independently at narrow widths", () => {
  const original = Object.getOwnPropertyDescriptor(process.stdout, "columns");
  try {
    Object.defineProperty(process.stdout, "columns", { configurable: true, value: 32 });
    const rows = stripVTControlCharacters(
      contextRows({ account: "tester", home: "/home/tester/very-long-home", mode: "direct" }),
    )
      .trimEnd()
      .split("\n");
    expect(rows).toHaveLength(4);
    expect(rows.every((line) => line.length <= 32)).toBe(true);
    expect(
      rows
        .slice(1, 3)
        .map((line) => line.slice(15))
        .join(""),
    ).toBe("/home/tester/very-long-home");
  } finally {
    if (original) Object.defineProperty(process.stdout, "columns", original);
    else Reflect.deleteProperty(process.stdout, "columns");
  }
});
