import { join } from "node:path";
import { expect, vi, test } from "vite-plus/test";
import { writePrivate } from "../local";
import { testHost } from "./test-host";
import { readRuntimes } from "./store";
import { localCall } from "./socket";
import { commands } from "./cli";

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
    expect.stringContaining("bad configured /missing failed launch_failed"),
  );
  expect(print).toHaveBeenCalledWith(
    expect.stringContaining("work configured " + process.execPath + " passed"),
  );
  await commands(call, ["check", "work"], print);
  await commands(call, ["remove", "bad"], print);
  expect(Object.keys(readRuntimes(host).runtimes)).toEqual(["work"]);
});
