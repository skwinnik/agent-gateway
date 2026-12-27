import { test, expect } from "vite-plus/test";
import { DatabaseSync } from "node:sqlite";
import {
  mkdtempSync,
  mkdirSync,
  chmodSync,
  lstatSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  rmSync,
  symlinkSync,
  linkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, spawnSync } from "node:child_process";

const source = new URL("../packages/process-storage/src/index.mjs", import.meta.url).href;
async function fixture(fn) {
  const root = mkdtempSync(join(tmpdir(), "process-storage-"));
  const stateDir = join(root, "state");
  mkdirSync(stateDir, { mode: 0o700 });
  try {
    await fn({ root, stateDir, file: join(stateDir, "state.sqlite"), api: await import(source) });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
function snapshot(dir) {
  return readdirSync(dir)
    .sort()
    .map((name) => {
      const path = join(dir, name);
      const s = lstatSync(path, { bigint: true });
      return {
        name,
        dev: s.dev,
        ino: s.ino,
        mode: s.mode,
        uid: s.uid,
        nlink: s.nlink,
        size: s.size,
        mtime: s.mtimeNs,
        ctime: s.ctimeNs,
        bytes: s.isFile() ? readFileSync(path).toString("hex") : null,
      };
    });
}
function rejectUnchanged(api, stateDir, role = "gateway") {
  const before = snapshot(stateDir);
  expect(() => api.openStore({ role, stateDir, create: true })).toThrow();
  expect(() => api.inspectStore({ role, stateDir })).toThrow();
  expect(snapshot(stateDir)).toEqual(before);
}
test("roles have exact metadata-only schema, durable generation, WAL/FULL and idempotent close", async () => {
  await fixture(({ root, api }) => {
    for (const role of ["gateway", "agent-host", "telegram"]) {
      const stateDir = join(root, role);
      const store = api.openStore({ role, stateDir, create: true });
      expect(store.metadata).toMatchObject({
        role,
        schemaVersion: 1,
        generation: 1,
        journalMode: "wal",
        synchronous: 2,
      });
      const identity = store.metadata.identity;
      expect(identity).toMatch(/^[a-f0-9-]{36}$/);
      for (const name of readdirSync(stateDir))
        expect(lstatSync(join(stateDir, name)).mode & 0o777).toBe(0o600);
      store.close();
      store.close();
      const before = snapshot(stateDir);
      expect(api.inspectStore({ role, stateDir })).toMatchObject({
        identity,
        generation: 1,
        role,
        schemaVersion: 1,
        journalMode: "wal",
      });
      expect(snapshot(stateDir)).toEqual(before);
      const again = api.openStore({ role, stateDir });
      expect(again.metadata).toMatchObject({ identity, generation: 2, synchronous: 2 });
      again.close();
      const d = new DatabaseSync(join(stateDir, "state.sqlite"), { readOnly: true });
      expect(
        d
          .prepare("SELECT name FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%'")
          .all()
          .map((row) => row.name),
      ).toEqual(["storage_metadata"]);
      expect(d.prepare("PRAGMA integrity_check").get().integrity_check).toBe("ok");
      d.close();
      rejectUnchanged(api, stateDir, role === "gateway" ? "telegram" : "gateway");
    }
  });
});
test("missing status/open do not create; existing empty and corrupt files never initialize", async () => {
  await fixture(({ api, root, stateDir, file }) => {
    const missing = join(root, "missing");
    expect(() => api.inspectStore({ role: "gateway", stateDir: missing })).toThrow(/missing/i);
    expect(() => api.openStore({ role: "gateway", stateDir: missing })).toThrow(/missing/i);
    expect(readdirSync(root)).toEqual(["state"]);
    for (const bytes of ["", "not a database"]) {
      writeFileSync(file, bytes, { mode: 0o600 });
      rejectUnchanged(api, stateDir);
    }
  });
});
test("oversized sparse main database is rejected before inspection copying or mutation", async () => {
  await fixture(({ stateDir, file }) => {
    const child = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `import assert from "node:assert/strict";
        import fs from "node:fs";
        import { syncBuiltinESMExports } from "node:module";
        const [source, stateDir, file] = process.argv.slice(1);
        const api = await import(source);
        fs.writeFileSync(file, "synthetic foreign database", { mode: 0o600 });
        const original = fs.mkdtempSync;
        let copies = 0;
        fs.mkdtempSync = () => { copies++; throw new Error("inspection copy attempted"); };
        syncBuiltinESMExports();
        try {
          for (const size of [8 * 1024 * 1024 + 1, 2 ** 40]) {
            fs.truncateSync(file, size);
            const before = fs.lstatSync(file, { bigint: true });
            const directory = fs.lstatSync(stateDir, { bigint: true });
            assert.throws(() => api.inspectStore({ role: "gateway", stateDir }), /size limit/);
            assert.throws(() => api.openStore({ role: "gateway", stateDir, create: true }), /size limit/);
            assert.equal(copies, 0);
            assert.deepEqual(fs.lstatSync(file, { bigint: true }), before);
            assert.deepEqual(fs.lstatSync(stateDir, { bigint: true }), directory);
            assert.deepEqual(fs.readdirSync(stateDir), ["state.sqlite"]);
          }
        } finally {
          fs.mkdtempSync = original;
          syncBuiltinESMExports();
        }`,
        source,
        stateDir,
        file,
      ],
      { env: {}, encoding: "utf8" },
    );
    expect(child.status, child.stderr).toBe(0);
  });
});
test("oversized logical database committed only in WAL is rejected unchanged", async () => {
  await fixture(({ api, stateDir, file }) => {
    api.openStore({ role: "gateway", stateDir, create: true }).close();
    const database = readFileSync(file);
    const child = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `import { DatabaseSync } from "node:sqlite";
        import { writeSync } from "node:fs";
        const db = new DatabaseSync(process.argv[1]);
        db.exec("PRAGMA wal_autocheckpoint=0; BEGIN; CREATE TABLE padding(value BLOB); INSERT INTO padding VALUES(zeroblob(8388608)); DROP TABLE padding; COMMIT");
        const bytes = db.prepare("PRAGMA page_count").get().page_count * db.prepare("PRAGMA page_size").get().page_size;
        writeSync(1, String(bytes));
        process.kill(process.pid, "SIGKILL");`,
        file,
      ],
      { env: {}, encoding: "utf8" },
    );
    expect(child.signal, child.stderr).toBe("SIGKILL");
    expect(Number(child.stdout)).toBeGreaterThan(8 * 1024 * 1024);
    expect(readFileSync(file)).toEqual(database);
    expect(lstatSync(file).size).toBeLessThan(8 * 1024 * 1024);
    expect(lstatSync(file + "-wal").size).toBeGreaterThan(8 * 1024 * 1024);
    const before = snapshot(stateDir);
    expect(() => api.inspectStore({ role: "gateway", stateDir })).toThrow(/size limit/);
    expect(() => api.openStore({ role: "gateway", stateDir, create: true })).toThrow(/size limit/);
    expect(snapshot(stateDir)).toEqual(before);
  });
});
test("logical size validation precedes all row materialization and permits the exact cap", async () => {
  const { validate } = await import("../packages/process-storage/src/schema.mjs");
  for (const pages of [2048, 2049]) {
    let rows = 0;
    const values = {
      "PRAGMA page_count": pages,
      "PRAGMA page_size": 4096,
      "PRAGMA application_id": 0x41475053,
      "PRAGMA user_version": 1,
      "PRAGMA journal_mode": "wal",
    };
    const db = {
      prepare(sql) {
        return {
          get: () => ({ value: values[sql] }),
          all: () => {
            rows++;
            throw new Error("synthetic row materialization");
          },
        };
      },
    };
    expect(() => validate(db, "gateway")).toThrow(
      pages === 2048 ? /synthetic row materialization/ : /size limit/,
    );
    expect(rows).toBe(pages === 2048 ? 1 : 0);
  }
});
test("foreign rollback and incompatible crash WAL are rejected without original mutations", async () => {
  await fixture(({ api, stateDir, file }) => {
    for (const wal of [false, true]) {
      const code = `import{DatabaseSync}from'node:sqlite';const d=new DatabaseSync(process.argv[1]);d.exec("${wal ? "PRAGMA journal_mode=WAL;" : ""}CREATE TABLE foreign_table(x);INSERT INTO foreign_table VALUES(9)");console.log(d.prepare('PRAGMA journal_mode').get().journal_mode);${wal ? "process.kill(process.pid,'SIGKILL')" : "d.close()"}`;
      const p = spawnSync(process.execPath, ["--input-type=module", "-e", code, file], {
        env: {},
        encoding: "utf8",
      });
      expect(wal ? p.signal : p.status).toBe(wal ? "SIGKILL" : 0);
      expect(p.stdout.trim()).toBe(wal ? "wal" : "delete");
      for (const name of readdirSync(stateDir)) chmodSync(join(stateDir, name), 0o600);
      rejectUnchanged(api, stateDir);
      for (const name of readdirSync(stateDir)) rmSync(join(stateDir, name));
    }
  });
});
test("incompatible schema committed only in WAL atop a valid closed store is rejected unchanged", async () => {
  await fixture(({ api, stateDir, file }) => {
    api.openStore({ role: "gateway", stateDir, create: true }).close();
    const database = readFileSync(file);
    const code = `import { DatabaseSync } from "node:sqlite";
      import { writeSync } from "node:fs";
      const db = new DatabaseSync(process.argv[1]);
      db.exec("PRAGMA wal_autocheckpoint=0; CREATE TABLE incompatible(value TEXT) STRICT");
      writeSync(1, db.prepare("PRAGMA journal_mode").get().journal_mode);
      process.kill(process.pid, "SIGKILL");`;
    const child = spawnSync(process.execPath, ["--input-type=module", "-e", code, file], {
      env: {},
      encoding: "utf8",
    });
    expect(child.signal, child.stderr).toBe("SIGKILL");
    expect(child.stdout).toBe("wal");
    expect(readFileSync(file)).toEqual(database);
    expect(lstatSync(file + "-wal").size).toBeGreaterThan(32);
    expect(readdirSync(stateDir).sort()).toEqual([
      "state.sqlite",
      "state.sqlite-shm",
      "state.sqlite-wal",
    ]);
    rejectUnchanged(api, stateDir);
    expect(() => api.inspectStore({ role: "gateway", stateDir })).toThrow(
      /Unsupported storage schema/,
    );
  });
});

for (const mode of ["identity", "settings", "wal-failure", "full-failure"]) {
  test("isolated original writer verification: " + mode, async () => {
    await fixture(({ root }) => {
      const child = spawnSync(
        process.execPath,
        [
          new URL("./fixtures/process-storage-verification.mjs", import.meta.url).pathname,
          root,
          mode,
        ],
        { env: {}, encoding: "utf8", timeout: 10000 },
      );
      expect(child.status, child.stderr).toBe(0);
      expect(child.stdout.trim()).toBe("verified: " + mode);
    });
  });
}

test("canonical protected locations reject pseudo paths, traversal, links and permissions", async () => {
  await fixture(({ api, root, stateDir, file }) => {
    for (const bad of [
      "",
      " ",
      ":memory:",
      "file:test",
      "relative",
      "/tmp/../tmp/test",
      stateDir + "/",
      stateDir + "/.",
      stateDir + "//child",
    ]) {
      expect(() => api.openStore({ role: "gateway", stateDir: bad, create: true })).toThrow();
    }
    const alias = join(root, "alias");
    symlinkSync(stateDir, alias);
    expect(() => api.openStore({ role: "gateway", stateDir: alias, create: true })).toThrow();
    chmodSync(stateDir, 0o755);
    rejectUnchanged(api, stateDir);
    chmodSync(stateDir, 0o700);
    mkdirSync(file);
    rejectUnchanged(api, stateDir);
    rmSync(file, { recursive: true });
    writeFileSync(file, "", { mode: 0o600 });
    linkSync(file, join(root, "hardlink"));
    rejectUnchanged(api, stateDir);
    rmSync(join(root, "hardlink"));
    chmodSync(file, 0o644);
    rejectUnchanged(api, stateDir);
    chmodSync(file, 0o600);
    rmSync(file);
    const s = api.openStore({ role: "gateway", stateDir, create: true });
    s.close();
    for (const suffix of ["-wal", "-shm", "-journal"]) {
      writeFileSync(file + suffix, "", { mode: 0o644 });
      rejectUnchanged(api, stateDir);
      rmSync(file + suffix);
      symlinkSync(file, file + suffix);
      rejectUnchanged(api, stateDir);
      rmSync(file + suffix);
    }
  });
});
test("exact schema, headers, generation and role validation rejects altered stores", async () => {
  for (const sql of [
    "PRAGMA user_version=2",
    "PRAGMA application_id=1",
    "CREATE TABLE extra(x)",
    "UPDATE storage_metadata SET role='telegram'",
    "UPDATE storage_metadata SET generation=-1",
  ]) {
    await fixture(({ api, stateDir, file }) => {
      api.openStore({ role: "gateway", stateDir, create: true }).close();
      const d = new DatabaseSync(file);
      d.exec(sql);
      d.close();
      rejectUnchanged(api, stateDir);
    });
  }
});
test("original writer locks fail closed without releasing same-process locks", async () => {
  await fixture(({ api, stateDir, file }) => {
    api.openStore({ role: "gateway", stateDir, create: true }).close();
    const d = new DatabaseSync(file);
    d.exec("BEGIN IMMEDIATE");
    try {
      expect(() => api.openStore({ role: "gateway", stateDir })).toThrow(/busy/);
      expect(() => api.inspectStore({ role: "gateway", stateDir })).toThrow(/busy/);
      const p = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          "import{DatabaseSync}from'node:sqlite';try{new DatabaseSync(process.argv[1]).exec('BEGIN IMMEDIATE');process.exit(2)}catch{process.exit(0)}",
          file,
        ],
        { env: {} },
      );
      expect(p.status).toBe(0);
    } finally {
      d.exec("ROLLBACK");
      d.close();
    }
  });
});
test("simultaneous initializers exclusively create one identity", async () => {
  await fixture(async ({ stateDir, api }) => {
    const code =
      "const m=await import(process.argv[1]);try{const s=m.openStore({role:'gateway',stateDir:process.argv[2],create:true});console.log(JSON.stringify(s.metadata));s.close()}catch{process.exitCode=1}";
    const run = () =>
      new Promise((resolve) => {
        const p = spawn(process.execPath, ["--input-type=module", "-e", code, source, stateDir], {
          env: {},
          stdio: ["ignore", "pipe", "ignore"],
        });
        let out = "";
        p.stdout.on("data", (b) => (out += b));
        p.on("exit", (status) => resolve({ status, out }));
      });
    const results = await Promise.all([run(), run(), run(), run()]);
    const successes = results.filter((r) => r.status === 0).map((r) => JSON.parse(r.out));
    expect(successes.length).toBeGreaterThan(0);
    expect(successes.filter((r) => r.generation === 1)).toHaveLength(1);
    expect(new Set(successes.map((r) => r.identity)).size).toBe(1);
    expect(api.inspectStore({ role: "gateway", stateDir }).identity).toBe(successes[0].identity);
  });
});

test("production transactions expose bounded metadata operations, no SQL or database", async () => {
  await fixture(({ api, stateDir }) => {
    const s = api.openStore({ role: "gateway", stateDir, create: true });
    try {
      let escaped;
      expect(
        s.transaction((tx) => {
          escaped = tx;
          expect(Object.keys(tx).sort()).toEqual(["advanceGeneration", "metadata"]);
          return tx.advanceGeneration().generation;
        }),
      ).toBe(2);
      expect(() => escaped.metadata()).toThrow(/expired/i);
      expect(() => s.transaction(async () => 1)).toThrow(/synchronous/i);
      // Deliberate thenable verifies the synchronous transaction boundary.
      // oxlint-disable-next-line unicorn/no-thenable
      expect(() => s.transaction(() => ({ then() {} }))).toThrow(/synchronous/i);
      expect(() => s.transaction(() => s.transaction(() => 1))).toThrow(/nested/i);
      expect(s.transaction((tx) => tx.metadata().generation)).toBe(2);
      expect(s.metadata.generation).toBe(2);
      expect(() =>
        s.transaction((tx) => {
          tx.advanceGeneration();
          throw new Error("synthetic rollback");
        }),
      ).toThrow("synthetic rollback");
      expect(s.metadata.generation).toBe(2);
      expect(s.db).toBeUndefined();
    } finally {
      s.close();
    }
  });
});
test("shared private transaction primitive commits related rows and rolls back callback/COMMIT failures", async () => {
  await fixture(async ({ file }) => {
    const { createTransactions } = await import("../packages/process-storage/src/transaction.mjs");
    const db = new DatabaseSync(file);
    db.exec(
      "PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; CREATE TABLE parent(id INTEGER PRIMARY KEY); CREATE TABLE child(id INTEGER PRIMARY KEY, parent_id INTEGER REFERENCES parent(id) DEFERRABLE INITIALLY DEFERRED)",
    );
    const engine = createTransactions(db, {
      parent: (id) => db.prepare("INSERT INTO parent VALUES (?)").run(id),
      child: (id, parent) => db.prepare("INSERT INTO child VALUES (?, ?)").run(id, parent),
    });
    try {
      expect(
        engine.transaction((tx) => {
          tx.parent(1);
          tx.child(1, 1);
          return "committed";
        }),
      ).toBe("committed");
      expect(() =>
        engine.transaction((tx) => {
          tx.parent(2);
          tx.child(2, 2);
          throw new Error("callback failure");
        }),
      ).toThrow("callback failure");
      expect(db.isTransaction).toBe(false);
      let escaped;
      engine.transaction((tx) => {
        escaped = tx;
      });
      expect(() => escaped.parent(9)).toThrow(/expired/i);
      expect(() =>
        engine.transaction((tx) => {
          tx.parent(3);
          tx.child(3, 99);
        }),
      ).toThrow(/FOREIGN KEY/);
      expect(db.isTransaction).toBe(false);
      expect(db.prepare("SELECT * FROM parent").all()).toEqual([{ id: 1 }]);
      expect(db.prepare("SELECT * FROM child").all()).toEqual([{ id: 1, parent_id: 1 }]);
      expect(() => engine.transaction(() => "success")).toThrow(/retired/i);
    } finally {
      db.close();
    }
  });
});
test("caught statement failures cannot turn a failed transaction into success", async () => {
  await fixture(async ({ file }) => {
    const { createTransactions } = await import("../packages/process-storage/src/transaction.mjs");
    const db = new DatabaseSync(file);
    db.exec("CREATE TABLE sample(id INTEGER PRIMARY KEY)");
    const engine = createTransactions(db, {
      insert: (id) => db.prepare("INSERT INTO sample VALUES (?)").run(id),
    });
    try {
      expect(() =>
        engine.transaction((tx) => {
          tx.insert(1);
          try {
            tx.insert(1);
          } catch {
            /* Deliberate consumer mistake. */
          }
          return "false success";
        }),
      ).toThrow();
      expect(db.prepare("SELECT * FROM sample").all()).toEqual([]);
      expect(() => engine.transaction(() => 1)).toThrow(/retired/);
    } finally {
      db.close();
    }
  });
});

test("real file replacement after preflight and after original write lock is rejected", async () => {
  for (const phase of ["preflight", "write-lock"]) {
    await fixture(({ root }) => {
      const p = spawnSync(
        process.execPath,
        [new URL("./fixtures/process-storage-race.mjs", import.meta.url).pathname, root, phase],
        { env: {}, encoding: "utf8" },
      );
      expect(p.status, p.stderr).toBe(0);
      expect(p.stdout).toContain("identity replacement rejected: " + phase);
    });
  }
});

test("private protection validators reject synthetic expected owners on real disposable state", async () => {
  await fixture(async ({ api, stateDir, file }) => {
    const { protectDirectory, protectFile } =
      await import("../packages/process-storage/src/location.mjs");
    const store = api.openStore({ role: "gateway", stateDir, create: true });
    try {
      writeFileSync(file + "-journal", "synthetic sidecar", { mode: 0o600 });
      const before = snapshot(stateDir);
      const directory = lstatSync(stateDir, { bigint: true });
      const owner = BigInt(process.geteuid());
      const foreign = owner + 1n;
      expect(directory.uid).toBe(owner);
      expect(() => protectDirectory(directory, owner)).not.toThrow();
      expect(() => protectDirectory(directory, foreign)).toThrow(/Unprotected storage directory/);
      expect(before.map((s) => s.name)).toEqual([
        "state.sqlite",
        "state.sqlite-journal",
        "state.sqlite-shm",
        "state.sqlite-wal",
      ]);
      for (const suffix of ["", "-wal", "-shm", "-journal"]) {
        const actual = lstatSync(file + suffix, { bigint: true });
        expect(actual.uid).toBe(owner);
        expect(() => protectFile(actual, owner)).not.toThrow();
        expect(() => protectFile(actual, foreign)).toThrow(/Unprotected storage file/);
      }
      expect(snapshot(stateDir)).toEqual(before);
      expect(lstatSync(stateDir, { bigint: true })).toMatchObject({
        dev: directory.dev,
        ino: directory.ino,
        uid: directory.uid,
        mode: directory.mode,
        mtimeNs: directory.mtimeNs,
        ctimeNs: directory.ctimeNs,
      });
    } finally {
      rmSync(file + "-journal");
      store.close();
    }
  });
});
test("valid crash WAL inspection preserves originals and reopen advances durable generation", async () => {
  await fixture(({ api, stateDir }) => {
    const p = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        "const{openStore}=await import(process.argv[1]);const s=openStore({role:'gateway',stateDir:process.argv[2],create:true});s.transaction(tx=>tx.advanceGeneration());process.kill(process.pid,'SIGKILL')",
        source,
        stateDir,
      ],
      { env: {}, encoding: "utf8" },
    );
    expect(p.signal, p.stderr).toBe("SIGKILL");
    expect(readdirSync(stateDir).sort()).toEqual([
      "state.sqlite",
      "state.sqlite-shm",
      "state.sqlite-wal",
    ]);
    const before = snapshot(stateDir);
    const metadata = api.inspectStore({ role: "gateway", stateDir });
    expect(metadata.generation).toBe(2);
    expect(snapshot(stateDir)).toEqual(before);
    const reopened = api.openStore({ role: "gateway", stateDir });
    expect(reopened.metadata).toMatchObject({
      identity: metadata.identity,
      generation: 3,
      synchronous: 2,
    });
    reopened.close();
  });
});
test("unsafe ancestors, FIFO databases, hardlinked sidecars and orphan sidecars fail closed", async () => {
  await fixture(({ api, root, stateDir, file }) => {
    chmodSync(root, 0o777);
    try {
      rejectUnchanged(api, stateDir);
    } finally {
      chmodSync(root, 0o700);
    }
    const fifo = spawnSync("mkfifo", ["-m", "600", file], { encoding: "utf8" });
    expect(fifo.status, fifo.stderr).toBe(0);
    rejectUnchanged(api, stateDir);
    rmSync(file);
    writeFileSync(file + "-wal", "", { mode: 0o600 });
    rejectUnchanged(api, stateDir);
    expect(() => api.inspectStore({ role: "gateway", stateDir })).toThrow(
      /Orphan storage sidecars/,
    );
    expect(() => api.openStore({ role: "gateway", stateDir })).toThrow(/Orphan storage sidecars/);
    rmSync(file + "-wal");
    api.openStore({ role: "gateway", stateDir, create: true }).close();
    writeFileSync(file + "-wal", "", { mode: 0o600 });
    linkSync(file + "-wal", join(root, "sidecar-alias"));
    rejectUnchanged(api, stateDir);
  });
});
test("failed rollback retires the shared primitive", async () => {
  await fixture(async ({ file }) => {
    const { createTransactions } = await import("../packages/process-storage/src/transaction.mjs");
    const db = new DatabaseSync(file);
    const engine = createTransactions(db, {});
    expect(() =>
      engine.transaction(() => {
        db.close();
        throw new Error("original callback failure");
      }),
    ).toThrow("original callback failure");
    expect(() => engine.transaction(() => "false success")).toThrow(/retired/);
  });
});

test("initial durability flush does not release the live SQLite database lock", async () => {
  await fixture(({ api, stateDir, file }) => {
    const store = api.openStore({ role: "gateway", stateDir, create: true });
    try {
      const ino = lstatSync(file, { bigint: true }).ino;
      const locks = readFileSync("/proc/locks", "utf8").split("\n");
      expect(locks.some((line) => line.includes(":" + ino + " "))).toBe(true);
    } finally {
      store.close();
    }
  });
});

test("existing protected state works beneath a trusted parent without read or write permission", async () => {
  await fixture(({ api, root, stateDir }) => {
    const first = api.openStore({ role: "gateway", stateDir, create: true });
    const identity = first.metadata.identity;
    first.close();
    chmodSync(root, 0o100);
    try {
      const before = snapshot(stateDir);
      expect(api.inspectStore({ role: "gateway", stateDir })).toMatchObject({
        identity,
        generation: 1,
      });
      expect(snapshot(stateDir)).toEqual(before);
      const reopened = api.openStore({ role: "gateway", stateDir });
      expect(reopened.metadata).toMatchObject({ identity, generation: 2 });
      reopened.close();
      expect(readdirSync(stateDir)).toEqual(["state.sqlite"]);
      // Idempotent init of an existing DB must also work under this parent.
      api.openStore({ role: "gateway", stateDir, create: true }).close();
      expect(readdirSync(stateDir)).toEqual(["state.sqlite"]);
    } finally {
      chmodSync(root, 0o700);
    }
  });
});

for (const mode of [
  "parent",
  "empty",
  "replacement",
  "race",
  "state",
  "concurrent",
  "interrupted-parent",
  "interrupted-state",
]) {
  test("durability sync retries and preservation: " + mode, async () => {
    await fixture(({ root }) => {
      const p = spawnSync(
        process.execPath,
        [new URL("./fixtures/process-storage-sync.mjs", import.meta.url).pathname, root, mode],
        { env: {}, encoding: "utf8" },
      );
      expect(p.status, p.stderr).toBe(0);
    });
  });
}
for (const kind of ["getter", "proxy"]) {
  test("rollback preserves hostile thrown value: " + kind, async () => {
    await fixture(({ api, stateDir }) => {
      const store = api.openStore({ role: "gateway", stateDir, create: true });
      let accessed = false;
      const revoked = Proxy.revocable({}, {});
      revoked.revoke();
      const thrown =
        kind === "proxy"
          ? revoked.proxy
          : Object.defineProperty({}, "errcode", {
              get() {
                accessed = true;
                throw new Error("getter invoked");
              },
            });
      let identical = false;
      let escaped;
      try {
        try {
          store.transaction((tx) => {
            escaped = tx;
            tx.advanceGeneration();
            throw thrown;
          });
        } catch (caught) {
          identical = caught === thrown;
        }
        expect(identical).toBe(true);
        expect(accessed).toBe(false);
        expect(() => escaped.metadata()).toThrow(/expired/);
        expect(store.metadata.generation).toBe(1);
      } finally {
        store.close();
      }
      expect(api.inspectStore({ role: "gateway", stateDir }).generation).toBe(1);
    });
  });
}
function boundaryPath(root, targetBytes) {
  const components = [];
  let remaining = targetBytes - Buffer.byteLength(root);
  while (remaining > 0) {
    // Include each separator and leave room for a nonempty final component.
    const bytes = Math.min(200, remaining === 202 ? 199 : remaining - 1);
    components.push("é".repeat(Math.floor(bytes / 2)) + (bytes % 2 ? "a" : ""));
    remaining -= bytes + 1;
  }
  return join(root, ...components);
}
test("UTF-8 generated path boundary accepts reopen and rejects before mutation", async () => {
  await fixture(({ api, root }) => {
    const overhead = Buffer.byteLength("/.storage-inspect-XXXXXX/state.sqlite-journal");
    for (const extra of [0, 1, 490 - Buffer.byteLength("/state.sqlite") - (511 - overhead)]) {
      // Simulate short Linux prefixes without creating anything at these paths.
      for (const prefix of ["/tmp/process-storage-XXXXXX", "/tmp/x", root]) {
        const simulated = boundaryPath(prefix, 511 - overhead + extra);
        expect(Buffer.byteLength(simulated) + overhead).toBe(511 + extra);
        for (const component of simulated.slice(prefix.length + 1).split("/")) {
          expect(Buffer.byteLength(component)).toBeGreaterThan(0);
          expect(Buffer.byteLength(component)).toBeLessThanOrEqual(200);
        }
      }
      const stateDir = boundaryPath(root, 511 - overhead + extra);
      const parent = stateDir.slice(0, stateDir.lastIndexOf("/"));
      mkdirSync(parent, { recursive: true, mode: 0o700 });
      expect(Buffer.byteLength(stateDir) + overhead).toBe(511 + extra);
      if (extra > 1) expect(Buffer.byteLength(join(stateDir, "state.sqlite"))).toBe(490);
      if (extra) {
        const before = readdirSync(parent);
        expect(() => api.openStore({ role: "gateway", stateDir, create: true })).toThrow(
          /path.*limit/i,
        );
        expect(readdirSync(parent)).toEqual(before);
      } else {
        const s = api.openStore({ role: "gateway", stateDir, create: true });
        const identity = s.metadata.identity;
        s.close();
        expect(api.inspectStore({ role: "gateway", stateDir }).identity).toBe(identity);
        api.openStore({ role: "gateway", stateDir, create: true }).close();
      }
    }
  });
});

for (const mode of [
  "sync-parent",
  "sync-state",
  "sync-file",
  "close-parent",
  "close-state",
  "close-file",
  "sparse",
  "capacity",
  "capacity-create-low",
  "capacity-sufficient",
  "capacity-late-new",
  "capacity-late-existing",
  "stall",
]) {
  test(
    "inspection and flush regression: " + mode,
    async () => {
      await fixture(({ root }) => {
        const p = spawnSync(
          process.execPath,
          [new URL("./fixtures/process-storage-bounds.mjs", import.meta.url).pathname, root, mode],
          { env: {}, encoding: "utf8", timeout: 12000, killSignal: "SIGKILL" },
        );
        expect(p.status, p.stderr).toBe(0);
      });
    },
    15000,
  );
}
