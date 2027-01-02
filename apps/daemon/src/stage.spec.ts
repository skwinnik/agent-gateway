import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vite-plus/test";
import { testHost } from "./runtimes/test-host";
import { currentDistribution, distribution, stage } from "./stage";
import { writePrivate } from "./local";

test("stages complete immutable releases and restarts independently of the source cache", () => {
  const host = testHost();
  writePrivate(host.config, "original identity");
  const source = join(host.home, "cache");
  const entry = join(source, "index.mjs");
  mkdirSync(join(source, "runtimes/pi"), { recursive: true });
  writeFileSync(entry, 'import "./runtimes/pi/index.mjs";');
  for (const name of ["LICENSE", "LICENSE.pi", "NOTICE", "THIRD-PARTY", "package.json"])
    writeFileSync(join(source, "runtimes/pi", name), "{}");
  const pi = join(source, "runtimes/pi/index.mjs");
  writeFileSync(pi, 'console.log("one");');
  const first = crypto.randomUUID();
  stage(host, entry, first);
  expect(currentDistribution(host, entry, first)).toBe(true);
  writeFileSync(pi, 'console.log("two");');
  expect(currentDistribution(host, entry, first)).toBe(false);
  const second = crypto.randomUUID();
  stage(host, entry, second);
  rmSync(join(distribution(host, second), "runtimes/pi/NOTICE"));
  expect(currentDistribution(host, entry, second)).toBe(false);
  rmSync(join(source, "runtimes/pi/NOTICE"));
  expect(() => stage(host, entry, crypto.randomUUID())).toThrow();
  rmSync(source, { recursive: true });
  expect(
    execFileSync(process.execPath, [join(distribution(host, first), "index.mjs")], {
      cwd: host.home,
      env: { HOME: host.home },
      encoding: "utf8",
    }),
  ).toBe("one\n");
  expect(readFileSync(host.config, "utf8")).toBe("original identity");
});
