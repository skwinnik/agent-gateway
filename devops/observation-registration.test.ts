import { expect, test, vi } from "vite-plus/test";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { observationGroups } from "./observation-contract.ts";

// Collect the actual registrars without executing their live callbacks. Unsupported
// test.skip/only/todo APIs fail collection rather than making a smaller green suite.
test("all modes collect the same 56 native, owned-job, process-loss and parent Host cases", async () => {
  const root = mkdtempSync(join(tmpdir(), "observation-registration-"));
  const contents = "export {};\n";
  const artifact = {
    path: join(root, "index.mjs"),
    sha256: createHash("sha256").update(contents).digest("hex"),
  };
  writeFileSync(artifact.path, contents);
  const previous = { input: process.env.OBSERVATION_INPUT, mode: process.env.OBSERVATION_MODE };
  const modes: Map<string, number>[] = [];
  try {
    for (const mode of ["source", "bundles", "accepted"]) {
      vi.resetModules();
      const groups: string[] = [];
      const cases = new Map<string, number>();
      const identities = new Set<string>();
      vi.doMock("vite-plus/test", () => ({
        expect,
        test(title: string, _run: unknown, timeout?: number) {
          expect(timeout).toBeGreaterThan(0);
          expect(timeout).toBeLessThanOrEqual(55000);
          const group = groups.join("/");
          cases.set(group, (cases.get(group) ?? 0) + 1);
          const identity = `${group}/${title}`;
          expect(identities.has(identity)).toBe(false);
          identities.add(identity);
        },
        describe(title: string, run: () => void) {
          groups.push(title);
          try {
            run();
          } finally {
            groups.pop();
          }
        },
        beforeAll() {},
        afterAll() {},
      }));
      const input = join(root, `${mode}.json`);
      writeFileSync(
        input,
        JSON.stringify({
          revision: "a".repeat(40),
          reportDirectory: root,
          ...(mode === "source"
            ? { resourcesFile: join(root, "prepared.json") }
            : { gateway: artifact, host: artifact, owned: artifact }),
        }),
      );
      process.env.OBSERVATION_INPUT = input;
      process.env.OBSERVATION_MODE = mode;
      await import("../tests/fixtures/observation-acceptance.ts");
      expect([...cases]).toEqual(observationGroups);
      modes.push(cases);
    }
    expect(modes).toHaveLength(3);
  } finally {
    vi.doUnmock("vite-plus/test");
    vi.resetModules();
    if (previous.input === undefined) delete process.env.OBSERVATION_INPUT;
    else process.env.OBSERVATION_INPUT = previous.input;
    if (previous.mode === undefined) delete process.env.OBSERVATION_MODE;
    else process.env.OBSERVATION_MODE = previous.mode;
    rmSync(root, { recursive: true, force: true });
  }
});

test("parent integration retains exactly its two lifecycle gates without adding observation cases", async () => {
  const titles: string[] = [];
  const cleanup: (() => void)[] = [];
  vi.resetModules();
  vi.doMock("vite-plus/test", () => ({
    expect,
    test(title: string) {
      titles.push(title);
    },
    beforeAll() {},
    afterAll(close: () => void) {
      cleanup.push(close);
    },
  }));
  try {
    const { registerParentHostAcceptance } =
      await import("../tests/fixtures/observation-registration.ts");
    registerParentHostAcceptance({
      entry: "/synthetic/accepted/index.mjs",
      revision: "a".repeat(40),
      hostBundle: "/synthetic/host.mjs",
    });
    expect(titles).toHaveLength(2);
    expect(titles.some((title) => title.includes("owned"))).toBe(true);
    expect(titles.some((title) => title.includes("CLI"))).toBe(true);
  } finally {
    for (const close of cleanup) close();
    vi.doUnmock("vite-plus/test");
    vi.resetModules();
  }
});
