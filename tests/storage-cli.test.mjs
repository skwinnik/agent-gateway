import { beforeAll, describe, test, expect } from "vite-plus/test";
import {
  mkdirSync,
  chmodSync,
  existsSync,
  readdirSync,
  lstatSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fixture, gatewayResourceFixture, launch, stop } from "./source-fixture.mjs";
import { openStore, inspectStore } from "../packages/process-storage/src/index.ts";

beforeAll(() => {
  if (process.env.STORAGE_BUNDLES !== "1") gatewayResourceFixture();
});

const offline = resolve("tests/fixtures/storage-offline.cjs");
function snapshot(dir) {
  // Closing a descriptor in the SQLite-owning process releases its POSIX locks.
  // Read fixture bytes in a separate process so the assertion cannot unlock it.
  const result = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
    import { readdirSync, lstatSync, readFileSync } from "node:fs";
    import { join } from "node:path";
    console.log(JSON.stringify(readdirSync(process.argv[1]).sort().map((name) => {
      const file = join(process.argv[1], name);
      const s = lstatSync(file, { bigint: true });
      return { name, mode: String(s.mode), ino: String(s.ino), mtime: String(s.mtimeNs), bytes: readFileSync(file).toString("hex") };
    })));
  `,
      dir,
    ],
    { encoding: "utf8", env: {}, timeout: 5000 },
  );
  expect(result.status).toBe(0);
  return JSON.parse(result.stdout);
}
function appFixture(app) {
  const f = fixture(app);
  const stateDir = join(f.dir, "state");
  const run = async (args, forbid = false) => {
    const child = launch(f.entry, args, {
      NODE_OPTIONS: `--require=${JSON.stringify(offline)}`,
      ...(forbid ? { FORBID_SQLITE: "1" } : {}),
    });
    try {
      return await child.done;
    } finally {
      await stop(child);
    }
  };
  return { ...f, stateDir, run, cleanup: () => rmSync(f.dir, { recursive: true, force: true }) };
}
async function withApp(app, fn) {
  const f = appFixture(app);
  try {
    await fn(f);
  } finally {
    f.cleanup();
  }
}
for (const app of ["gateway", "agent-host", "telegram"]) {
  describe(`${app} storage generations`, () => {
    for (const generation of [1, 2]) {
      test(`generation ${generation} commits and reports status without mutation`, async () => {
        await withApp(app, async ({ stateDir, run }) => {
          if (generation === 2) {
            const first = openStore({ role: app, stateDir, create: true });
            first.close();
            expect(inspectStore({ role: app, stateDir })).toMatchObject({
              role: app,
              schemaVersion: 1,
              generation: 1,
              journalMode: "wal",
            });
          }
          const result = await run(["storage", "init", "--state-dir", stateDir]);
          expect(result).toMatchObject({
            code: 0,
            signal: null,
            stdout: `${app}: storage initialized\n`,
          });
          expect(result.stderr).not.toMatch(/NETWORK_FORBIDDEN|Error:|at /);
          const metadata = inspectStore({ role: app, stateDir });
          expect(metadata).toMatchObject({
            role: app,
            schemaVersion: 1,
            generation,
            journalMode: "wal",
          });
          const before = snapshot(stateDir);
          const status = await run(["storage", "status", "--state-dir", stateDir]);
          expect(status.code).toBe(0);
          expect(status.stdout).toBe(
            JSON.stringify({
              role: app,
              schemaVersion: 1,
              journalMode: "wal",
              validation: "valid",
            }) + "\n",
          );
          expect(snapshot(stateDir)).toEqual(before);
          if (generation === 2) {
            const store = openStore({ role: app, stateDir });
            try {
              for (const name of readdirSync(stateDir))
                expect(lstatSync(join(stateDir, name)).mode & 0o777).toBe(0o600);
            } finally {
              store.close();
            }
          }
        });
      });
    }
  });
  test(`${app} missing status creates nothing`, async () => {
    await withApp(app, async ({ stateDir, run }) => {
      for (const directoryExists of [false, true]) {
        if (directoryExists) mkdirSync(stateDir, { mode: 0o700 });
        const result = await run(["storage", "status", "--state-dir", stateDir]);
        expect(result).toMatchObject({ code: 1, stdout: "", signal: null });
        expect(result.stderr.replace(/^.*ExperimentalWarning.*\n.*trace-warnings.*\n/gm, "")).toBe(
          `${app}: storage missing\n`,
        );
        expect(existsSync(stateDir)).toBe(directoryExists);
        if (directoryExists) expect(readdirSync(stateDir)).toEqual([]);
      }
    });
  });
  test(`${app} exact arguments reject before SQLite or network`, async () => {
    await withApp(app, async ({ stateDir, run }) => {
      const bad = [
        ["storage"],
        ["storage", "init"],
        ["storage", "status", "--state-dir"],
        ["storage", "init", "--state-dir", stateDir, "extra"],
        ["storage", "init", "--state-dir", stateDir, "--state-dir", stateDir],
        ["storage", "init", "--state-dir", stateDir, "--role", "gateway"],
        ["storage", "init", "--role", app],
        ["storage", "other", "--state-dir", stateDir],
        ["storage", "status", "--state-dir=" + stateDir],
        ...[
          "",
          "relative",
          ":memory:",
          "file:state",
          "/",
          stateDir + "/",
          stateDir + "/../state",
          stateDir + "//child",
          stateDir + "\n",
        ].map((p) => ["storage", "init", "--state-dir", p]),
      ];
      for (const args of bad) {
        const result = await run(args, true);
        expect(result.code, JSON.stringify(args)).toBe(1);
        expect(result.stdout).toBe("");
        expect(result.stderr).toMatch(/Invalid arguments/);
        expect(result.stderr).not.toMatch(/SQLITE_FORBIDDEN|NETWORK_FORBIDDEN|ExperimentalWarning/);
        expect(result.stderr.length).toBeLessThan(400);
        expect(result.stderr).not.toContain(stateDir);
      }
      expect(existsSync(stateDir)).toBe(false);
    });
  }, 20000);
  test(`${app} rejected stores remain unchanged and errors reveal no internals`, async () => {
    await withApp(app, async ({ stateDir, run }) => {
      mkdirSync(stateDir, { mode: 0o700 });
      const file = join(stateDir, "state.sqlite");
      for (const scenario of ["corrupt", "foreign", "role", "mode", "schema"]) {
        rmSync(file, { force: true });
        if (scenario === "corrupt")
          writeFileSync(file, "synthetic corrupt database", { mode: 0o600 });
        else if (scenario === "foreign") {
          const db = new DatabaseSync(file);
          db.exec("CREATE TABLE unrelated (id)");
          db.close();
          chmodSync(file, 0o600);
        } else {
          const store = openStore({
            role: scenario === "role" ? (app === "gateway" ? "telegram" : "gateway") : app,
            stateDir,
            create: true,
          });
          store.close();
          if (scenario === "mode") chmodSync(file, 0o644);
          if (scenario === "schema") {
            const db = new DatabaseSync(file);
            db.exec("PRAGMA user_version=9");
            db.close();
          }
        }
        const before = snapshot(stateDir);
        for (const operation of ["init", "status"]) {
          const result = await run(["storage", operation, "--state-dir", stateDir]);
          expect(result.code).toBe(1);
          expect(result.stdout).toBe("");
          expect(result.stderr).toContain(`${app}: storage unavailable\n`);
          expect(result.stderr).not.toMatch(/state.sqlite|SQLITE_|Error:|at /);
          expect(result.stderr).not.toContain(stateDir);
          expect(snapshot(stateDir)).toEqual(before);
        }
      }
    });
  }, 20000);
  test(`${app} status checks original busy store without claiming copied lock availability`, async () => {
    await withApp(app, async ({ stateDir, run }) => {
      const store = openStore({ role: app, stateDir, create: true });
      try {
        const before = snapshot(stateDir);
        for (const op of ["status", "init"]) {
          const result = await run(["storage", op, "--state-dir", stateDir]);
          expect(result.code).toBe(1);
          expect(result.stdout).toBe("");
          expect(snapshot(stateDir)).toEqual(before);
        }
      } finally {
        store.close();
      }
    });
  });
  test(`${app} offline help does not load SQLite`, async () => {
    await withApp(app, async ({ run }) => {
      for (const args of app === "gateway" ? [["--help"]] : [[], ["--help"]]) {
        const result = await run(args, true);
        expect(result.code).toBe(0);
        expect(result.stderr).toBe("");
        expect(result.stdout).toContain(app);
      }
    });
  });
}

test.each(["gateway", "agent-host", "telegram"])(
  "%s withholds init success on close failure",
  async (app) => {
    const { dir, entry } = fixture(app);
    const stateDir = join(dir, "state");
    const child = launch(entry, ["storage", "init", "--state-dir", stateDir], {
      NODE_OPTIONS: `--require=${JSON.stringify(resolve("tests/fixtures/storage-lifecycle.cjs"))}`,
      STORAGE_EVENTS: join(dir, "events"),
      FAIL_CLOSE: "1",
    });
    try {
      expect(await child.done).toMatchObject({ code: 1, signal: null, stdout: "" });
      expect(inspectStore({ role: app, stateDir })).toMatchObject({ generation: 1 });
    } finally {
      await stop(child);
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
