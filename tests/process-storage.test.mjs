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
import { createHash, X509Certificate } from "node:crypto";

const source = new URL("../packages/process-storage/src/index.ts", import.meta.url).href;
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
        new URL("./fixtures/process-storage-child.ts", import.meta.url).pathname,
        "oversized-sparse",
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
        new URL("./fixtures/process-storage-child.ts", import.meta.url).pathname,
        "oversized-wal",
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
  const { validate } = await import("../packages/process-storage/src/schema.ts");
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
      const p = spawnSync(
        process.execPath,
        [
          new URL("./fixtures/process-storage-child.ts", import.meta.url).pathname,
          wal ? "foreign-wal" : "foreign-rollback",
          file,
        ],
        { env: {}, encoding: "utf8" },
      );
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
    const child = spawnSync(
      process.execPath,
      [
        new URL("./fixtures/process-storage-child.ts", import.meta.url).pathname,
        "incompatible-wal",
        file,
      ],
      { env: {}, encoding: "utf8" },
    );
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
          new URL("./fixtures/process-storage-child.ts", import.meta.url).pathname,
          "lock-contender",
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
    const run = () =>
      new Promise((resolve) => {
        const p = spawn(
          process.execPath,
          [
            new URL("./fixtures/process-storage-child.ts", import.meta.url).pathname,
            "simultaneous-init",
            stateDir,
          ],
          {
            env: {},
            stdio: ["ignore", "pipe", "ignore"],
          },
        );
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
          expect(Object.keys(tx).sort()).toEqual([
            "admitAgentNonce",
            "advanceGeneration",
            "beginHostIdentity",
            "canEnroll",
            "checkChannelAccess",
            "completeHostIdentity",
            "consumeLink",
            "createChannel",
            "createChat",
            "initializeChannels",
            "initializeRegistry",
            "isCurrent",
            "issueLink",
            "listChannels",
            "metadata",
            "pageChats",
            "readAgentCredential",
            "readHostIdentity",
            "readIssuer",
            "registrySnapshot",
            "replaceChatGrants",
            "revokeLink",
            "rotateChannelCredential",
            "setAgentDisabled",
            "setChannelState",
            "setDefaultTtl",
          ]);
          expect(tx.db).toBeUndefined();
          expect(tx.exec).toBeUndefined();
          expect(tx.prepare).toBeUndefined();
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
    const { createTransactions } = await import("../packages/process-storage/src/transaction.ts");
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
    const { createTransactions } = await import("../packages/process-storage/src/transaction.ts");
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
      await import("../packages/process-storage/src/location.ts");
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
        new URL("./fixtures/process-storage-child.ts", import.meta.url).pathname,
        "valid-crash-wal",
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
    const { createTransactions } = await import("../packages/process-storage/src/transaction.ts");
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

function certificateFixture(root, agentId, reuseIssuer = false) {
  const command = (args) => {
    const result = spawnSync("openssl", args, { stdio: "ignore", timeout: 5000 });
    if (result.status !== 0) throw new Error("Certificate fixture unavailable");
  };
  const caKey = join(root, "ca.key");
  const caCert = join(root, "ca.crt");
  const leafKey = join(root, "leaf.key");
  const request = join(root, "leaf.csr");
  const leafCert = join(root, "leaf.crt");
  const extension = join(root, "leaf.ext");
  if (!reuseIssuer)
    command([
      "req",
      "-x509",
      "-newkey",
      "ec",
      "-pkeyopt",
      "ec_paramgen_curve:prime256v1",
      "-nodes",
      "-subj",
      "/CN=Agent Gateway Enrollment CA",
      "-addext",
      "basicConstraints=critical,CA:TRUE,pathlen:0",
      "-keyout",
      caKey,
      "-out",
      caCert,
    ]);
  writeFileSync(
    extension,
    `basicConstraints=CA:FALSE\nkeyUsage=digitalSignature\nextendedKeyUsage=clientAuth\nsubjectAltName=URI:urn:agent-gateway:agent:${agentId}\n`,
  );
  command([
    "req",
    "-new",
    "-newkey",
    "ec",
    "-pkeyopt",
    "ec_paramgen_curve:prime256v1",
    "-nodes",
    "-subj",
    `/CN=${agentId}`,
    "-keyout",
    leafKey,
    "-out",
    request,
  ]);
  command([
    "x509",
    "-req",
    "-in",
    request,
    "-CA",
    caCert,
    "-CAkey",
    caKey,
    "-CAcreateserial",
    "-days",
    "1",
    "-extfile",
    extension,
    "-out",
    leafCert,
  ]);
  const certificatePem = readFileSync(leafCert, "utf8");
  const cert = new X509Certificate(certificatePem);
  return {
    issuer: {
      privateKeyPem: readFileSync(caKey, "utf8"),
      issuerCertificatePem: readFileSync(caCert, "utf8"),
    },
    agent: {
      id: agentId,
      spki: createHash("sha256")
        .update(cert.publicKey.export({ type: "spki", format: "der" }))
        .digest("hex"),
      certificatePem,
      fingerprint: createHash("sha256").update(cert.raw).digest("hex"),
    },
  };
}
function initializeChannelFixture({ api, stateDir, file, root }, withAgent = false) {
  const agentId = "00000000-0000-4000-8000-000000000001";
  const certs = certificateFixture(root, agentId);
  const store = api.openStore({ role: "gateway", stateDir, create: true });
  store.transaction((tx) => tx.initializeRegistry(certs.issuer));
  const v3 = store.metadata.identity;
  store.close();
  if (withAgent) {
    const db = new DatabaseSync(file);
    db.prepare(
      "INSERT INTO agents (id, spki_sha256, certificate_pem, created_at, certificate_fingerprint) VALUES (?, ?, ?, ?, ?)",
    ).run(
      agentId,
      certs.agent.spki,
      certs.agent.certificatePem,
      Date.now(),
      certs.agent.fingerprint,
    );
    db.close();
  }
  return { v3, agentId, certs };
}
test("channel migration validates v3 and v4 while retaining replay and registry", async () => {
  await fixture((context) => {
    const { api, stateDir, file } = context;
    const { v3, agentId, certs } = initializeChannelFixture(context, true);
    expect(api.inspectStore({ role: "gateway", stateDir })).toMatchObject({
      schemaVersion: 3,
      identity: v3,
    });
    const before = snapshot(stateDir);
    expect(api.inspectStore({ role: "gateway", stateDir }).schemaVersion).toBe(3);
    expect(snapshot(stateDir)).toEqual(before);
    const store = api.openStore({ role: "gateway", stateDir });
    store.transaction((tx) => tx.initializeChannels());
    store.transaction((tx) => tx.initializeChannels());
    expect(store.metadata).toMatchObject({ schemaVersion: 4, identity: v3 });
    expect(
      store.transaction((tx) => tx.registrySnapshot(Date.now()).agents.map((a) => a.id)),
    ).toContain(agentId);
    expect(
      store.transaction((tx) => tx.readAgentCredential(certs.agent.fingerprint)?.agentId),
    ).toBe(agentId);
    store.close();
    expect(api.inspectStore({ role: "gateway", stateDir }).schemaVersion).toBe(4);
    const reopen = api.openStore({ role: "gateway", stateDir });
    expect(reopen.transaction((tx) => tx.listChannels())).toEqual({ channels: [] });
    reopen.close();
    const db = new DatabaseSync(file);
    db.exec("PRAGMA ignore_check_constraints=ON");
    db.exec("UPDATE agents SET eligibility_incarnation=0");
    db.close();
    rejectUnchanged(api, stateDir);
  });
});

test("channel policy rotates credentials, replaces grants and invalidates immutable scopes", async () => {
  await fixture((context) => {
    const { api, stateDir } = context;
    const { agentId } = initializeChannelFixture(context, true);
    const store = api.openStore({ role: "gateway", stateDir });
    const first = "a".repeat(64);
    const second = "b".repeat(64);
    const request = {
      verifier: first,
      destination: "chat",
      agentId,
      topic: { id: "topic", parentChatId: "chat" },
    };
    try {
      store.transaction((tx) => tx.initializeChannels());
      expect(store.transaction((tx) => tx.createChannel({ id: "alpha-1", enabled: true }))).toEqual(
        { id: "alpha-1", enabled: true, hasCredential: false },
      );
      expect(
        store.transaction((tx) => tx.createChannel({ id: "beta-2", enabled: true })),
      ).toBeTruthy();
      expect(
        store.transaction((tx) => tx.createChat({ channelId: "alpha-1", chatId: "chat" })),
      ).toEqual({ channelId: "alpha-1", chatId: "chat", agentIds: [] });
      expect(
        store.transaction((tx) => tx.createChat({ channelId: "alpha-1", chatId: "other" })),
      ).toBeTruthy();
      expect(
        store.transaction((tx) => tx.createChat({ channelId: "beta-2", chatId: "chat" })),
      ).toBeTruthy();
      expect(
        store.transaction((tx) => tx.rotateChannelCredential({ id: "alpha-1", verifier: first })),
      ).toBe(true);
      expect(
        store.transaction((tx) => tx.rotateChannelCredential({ id: "alpha-1", verifier: first })),
      ).toBe(false);
      expect(
        store.transaction((tx) =>
          tx.checkChannelAccess({ verifier: first, destination: "chat", agentId }),
        ),
      ).toBe("denied");
      expect(
        store.transaction((tx) =>
          tx.replaceChatGrants({ channelId: "alpha-1", chatId: "chat", agentIds: [agentId] }),
        ),
      ).toEqual({ channelId: "alpha-1", chatId: "chat", agentIds: [agentId] });
      const scope = store.transaction((tx) => tx.checkChannelAccess(request));
      expect(typeof scope).toBe("object");
      expect(Object.isFrozen(scope)).toBe(true);
      expect(store.transaction((tx) => tx.isCurrent(scope))).toBe(true);
      expect(
        store.transaction((tx) =>
          tx.checkChannelAccess({
            ...request,
            destination: "other",
            topic: { id: "topic", parentChatId: "other" },
          }),
        ),
      ).toBe("conflict");
      expect(
        store.transaction((tx) =>
          tx.replaceChatGrants({ channelId: "alpha-1", chatId: "chat", agentIds: [] }),
        ),
      ).toBeTruthy();
      expect(store.transaction((tx) => tx.isCurrent(scope))).toBe(false);
      expect(store.transaction((tx) => tx.checkChannelAccess(request))).toBe("denied");
      store.transaction((tx) =>
        tx.replaceChatGrants({ channelId: "alpha-1", chatId: "chat", agentIds: [agentId] }),
      );
      expect(store.transaction((tx) => tx.isCurrent(scope))).toBe(false);
      const fresh = store.transaction((tx) => tx.checkChannelAccess(request));
      expect(store.transaction((tx) => tx.isCurrent(fresh))).toBe(true);
      expect(
        store.transaction((tx) => tx.rotateChannelCredential({ id: "alpha-1", verifier: second })),
      ).toBe(true);
      expect(store.transaction((tx) => tx.checkChannelAccess(request))).toBe("unauthorized");
      expect(store.transaction((tx) => tx.isCurrent(fresh))).toBe(false);
      const next = store.transaction((tx) =>
        tx.checkChannelAccess({ ...request, verifier: second }),
      );
      expect(store.transaction((tx) => tx.isCurrent(next))).toBe(true);
      store.transaction((tx) => tx.setAgentDisabled(agentId, true));
      expect(store.transaction((tx) => tx.isCurrent(next))).toBe(false);
      store.transaction((tx) => tx.setAgentDisabled(agentId, false));
      expect(store.transaction((tx) => tx.isCurrent(next))).toBe(false);
      expect(() =>
        store.transaction((tx) =>
          tx.replaceChatGrants({
            channelId: "alpha-1",
            chatId: "chat",
            agentIds: [agentId, agentId],
          }),
        ),
      ).toThrow();
    } finally {
      store.close();
    }
    const reopen = api.openStore({ role: "gateway", stateDir });
    expect(reopen.transaction((tx) => tx.listChannels()).channels).toEqual([
      { id: "alpha-1", enabled: true, hasCredential: true },
      { id: "beta-2", enabled: true, hasCredential: false },
    ]);
    expect(reopen.transaction((tx) => tx.checkChannelAccess(request))).toBe("unauthorized");
    reopen.close();
  });
});

test("channel scopes stay revoked across an async gate while independent scopes remain current", async () => {
  await fixture((context) => {
    const { api, stateDir } = context;
    const { agentId } = initializeChannelFixture(context, true);
    const store = api.openStore({ role: "gateway", stateDir });
    try {
      store.transaction((tx) => tx.initializeChannels());
      for (const id of ["alpha", "beta"]) {
        store.transaction((tx) => tx.createChannel({ id, enabled: true }));
        store.transaction((tx) =>
          tx.rotateChannelCredential({ id, verifier: (id === "alpha" ? "a" : "b").repeat(64) }),
        );
        store.transaction((tx) => tx.createChat({ channelId: id, chatId: "chat" }));
        store.transaction((tx) =>
          tx.replaceChatGrants({ channelId: id, chatId: "chat", agentIds: [agentId] }),
        );
      }
      const request = { verifier: "a".repeat(64), destination: "chat", agentId };
      const active = store.transaction((tx) => tx.checkChannelAccess(request));
      const independent = store.transaction((tx) =>
        tx.checkChannelAccess({ ...request, verifier: "b".repeat(64) }),
      );
      expect(store.transaction((tx) => tx.isCurrent(active))).toBe(true);
      let release;
      const gate = new Promise((resolve) => {
        release = resolve;
      });
      const pending = (async () => {
        await gate;
        return store.transaction((tx) => tx.isCurrent(active));
      })();
      store.transaction((tx) =>
        tx.replaceChatGrants({ channelId: "alpha", chatId: "chat", agentIds: [agentId] }),
      );
      expect(store.transaction((tx) => tx.isCurrent(active))).toBe(false);
      expect(store.transaction((tx) => tx.isCurrent(independent))).toBe(true);
      release();
      return pending
        .then((current) => {
          expect(current).toBe(false);
          const fresh = store.transaction((tx) => tx.checkChannelAccess(request));
          expect(store.transaction((tx) => tx.isCurrent(fresh))).toBe(true);
          store.transaction((tx) => tx.setChannelState({ id: "alpha", enabled: false }));
          expect(store.transaction((tx) => tx.isCurrent(fresh))).toBe(false);
          expect(store.transaction((tx) => tx.isCurrent(independent))).toBe(true);
          store.transaction((tx) => tx.setChannelState({ id: "alpha", enabled: true }));
          expect(store.transaction((tx) => tx.isCurrent(fresh))).toBe(false);
          expect(store.transaction((tx) => tx.isCurrent(independent))).toBe(true);
        })
        .finally(() => store.close());
    } catch (error) {
      store.close();
      throw error;
    }
  });
});

test("channel scope issued by rolled-back grant never becomes current on later same grant", async () => {
  await fixture((context) => {
    const { api, stateDir } = context;
    const { agentId } = initializeChannelFixture(context, true);
    const store = api.openStore({ role: "gateway", stateDir });
    try {
      store.transaction((tx) => tx.initializeChannels());
      store.transaction((tx) => tx.createChannel({ id: "alpha", enabled: true }));
      store.transaction((tx) =>
        tx.rotateChannelCredential({ id: "alpha", verifier: "a".repeat(64) }),
      );
      store.transaction((tx) => tx.createChat({ channelId: "alpha", chatId: "chat" }));
      const request = { verifier: "a".repeat(64), destination: "chat", agentId };
      let rolledBack;
      expect(() =>
        store.transaction((tx) => {
          tx.replaceChatGrants({ channelId: "alpha", chatId: "chat", agentIds: [agentId] });
          rolledBack = tx.checkChannelAccess(request);
          throw new Error("rollback grant");
        }),
      ).toThrow("rollback grant");
      expect(store.transaction((tx) => tx.checkChannelAccess(request))).toBe("denied");
      store.transaction((tx) =>
        tx.replaceChatGrants({ channelId: "alpha", chatId: "chat", agentIds: [agentId] }),
      );
      expect(store.transaction((tx) => tx.isCurrent(rolledBack))).toBe(false);
      const committed = store.transaction((tx) => tx.checkChannelAccess(request));
      expect(store.transaction((tx) => tx.isCurrent(committed))).toBe(true);
    } finally {
      store.close();
    }
  });
});

test("channel migration rolls back atomically and rejects malformed channel rows", async () => {
  await fixture((context) => {
    const { api, stateDir, file } = context;
    initializeChannelFixture(context);
    const store = api.openStore({ role: "gateway", stateDir });
    expect(() =>
      store.transaction((tx) => {
        tx.initializeChannels();
        throw new Error("synthetic interruption");
      }),
    ).toThrow("synthetic interruption");
    expect(store.metadata.schemaVersion).toBe(3);
    store.transaction((tx) => tx.initializeChannels());
    store.transaction((tx) => tx.createChannel({ id: "alpha", enabled: true }));
    store.close();
    const db = new DatabaseSync(file);
    db.exec("PRAGMA ignore_check_constraints=ON");
    db.exec("UPDATE channels SET id='Bad' WHERE id='alpha'");
    db.close();
    rejectUnchanged(api, stateDir);
  });
});

test("channel credential crash boundaries reopen at whole committed state", async () => {
  await fixture((context) => {
    const { api, stateDir } = context;
    initializeChannelFixture(context);
    const setup = api.openStore({ role: "gateway", stateDir });
    setup.transaction((tx) => tx.initializeChannels());
    setup.transaction((tx) => tx.createChannel({ id: "alpha", enabled: true }));
    setup.transaction((tx) =>
      tx.rotateChannelCredential({ id: "alpha", verifier: "a".repeat(64) }),
    );
    setup.close();
    const run = (phase) =>
      spawnSync(
        process.execPath,
        [
          new URL("../packages/process-storage/src/channel-crash-child.ts", import.meta.url)
            .pathname,
          stateDir,
          phase,
        ],
        { env: {}, encoding: "utf8", timeout: 10000 },
      );
    expect(run("before").signal).toBe("SIGKILL");
    const first = api.openStore({ role: "gateway", stateDir });
    expect(
      first.transaction((tx) =>
        tx.checkChannelAccess({
          verifier: "a".repeat(64),
          destination: "chat",
          agentId: "00000000-0000-4000-8000-000000000001",
        }),
      ),
    ).toBe("denied");
    expect(
      first.transaction((tx) =>
        tx.checkChannelAccess({
          verifier: "b".repeat(64),
          destination: "chat",
          agentId: "00000000-0000-4000-8000-000000000001",
        }),
      ),
    ).toBe("unauthorized");
    first.close();
    expect(run("after").signal).toBe("SIGKILL");
    const second = api.openStore({ role: "gateway", stateDir });
    expect(
      second.transaction((tx) =>
        tx.checkChannelAccess({
          verifier: "a".repeat(64),
          destination: "chat",
          agentId: "00000000-0000-4000-8000-000000000001",
        }),
      ),
    ).toBe("unauthorized");
    expect(
      second.transaction((tx) =>
        tx.checkChannelAccess({
          verifier: "c".repeat(64),
          destination: "chat",
          agentId: "00000000-0000-4000-8000-000000000001",
        }),
      ),
    ).toBe("denied");
    second.close();
  });
});

test("channel grant replacement crash boundaries reopen with no partial grants", async () => {
  await fixture((context) => {
    const { api, stateDir, file, root } = context;
    const { agentId } = initializeChannelFixture(context, true);
    const otherId = "00000000-0000-4000-8000-000000000002";
    const other = certificateFixture(root, otherId, true).agent;
    const db = new DatabaseSync(file);
    db.prepare(
      "INSERT INTO agents (id, spki_sha256, certificate_pem, created_at, certificate_fingerprint) VALUES (?, ?, ?, ?, ?)",
    ).run(otherId, other.spki, other.certificatePem, Date.now(), other.fingerprint);
    db.close();
    const setup = api.openStore({ role: "gateway", stateDir });
    setup.transaction((tx) => tx.initializeChannels());
    setup.transaction((tx) => tx.createChannel({ id: "alpha", enabled: true }));
    setup.transaction((tx) =>
      tx.rotateChannelCredential({ id: "alpha", verifier: "a".repeat(64) }),
    );
    setup.transaction((tx) => tx.createChat({ channelId: "alpha", chatId: "chat" }));
    setup.close();
    const run = (phase) =>
      spawnSync(
        process.execPath,
        [
          new URL("../packages/process-storage/src/channel-crash-child.ts", import.meta.url)
            .pathname,
          stateDir,
          phase,
        ],
        { env: {}, encoding: "utf8", timeout: 10000 },
      );
    const verify = (expected) => {
      const reopen = api.openStore({ role: "gateway", stateDir });
      try {
        expect(
          reopen.transaction(
            (tx) => tx.pageChats({ channelId: "alpha", after: null, limit: 1 })?.items,
          ),
        ).toEqual([{ id: "chat", agentIds: expected }]);
        for (const id of [agentId, otherId]) {
          const access = reopen.transaction((tx) =>
            tx.checkChannelAccess({
              verifier: "a".repeat(64),
              destination: "chat",
              agentId: id,
            }),
          );
          expect(
            typeof access === "object" ? reopen.transaction((tx) => tx.isCurrent(access)) : access,
          ).toBe(expected.includes(id) ? true : "denied");
        }
      } finally {
        reopen.close();
      }
    };
    expect(run("grants-before").signal).toBe("SIGKILL");
    verify([]);
    expect(run("grants-after").signal).toBe("SIGKILL");
    verify([agentId, otherId]);
  });
});

test("channel and grant limits reject changes without partial policy writes", async () => {
  await fixture((context) => {
    const { api, stateDir } = context;
    const { agentId } = initializeChannelFixture(context, true);
    const store = api.openStore({ role: "gateway", stateDir });
    try {
      store.transaction((tx) => tx.initializeChannels());
      for (let n = 0; n < 32; n++)
        expect(
          store.transaction((tx) => tx.createChannel({ id: `channel-${n}`, enabled: true })),
        ).toBeTruthy();
      expect(
        store.transaction((tx) => tx.createChannel({ id: "channel-32", enabled: true })),
      ).toBeNull();
      expect(store.transaction((tx) => tx.listChannels().channels)).toHaveLength(32);
      store.transaction((tx) => tx.createChat({ channelId: "channel-0", chatId: "chat" }));
      store.transaction((tx) =>
        tx.replaceChatGrants({ channelId: "channel-0", chatId: "chat", agentIds: [agentId] }),
      );
      expect(
        store.transaction((tx) =>
          tx.replaceChatGrants({
            channelId: "channel-0",
            chatId: "chat",
            agentIds: ["00000000-0000-4000-8000-000000000002"],
          }),
        ),
      ).toBeNull();
      expect(
        store.transaction(
          (tx) => tx.pageChats({ channelId: "channel-0", after: null, limit: 100 })?.items,
        ),
      ).toEqual([{ id: "chat", agentIds: [agentId] }]);
      expect(() =>
        store.transaction((tx) =>
          tx.replaceChatGrants({
            channelId: "channel-0",
            chatId: "chat",
            agentIds: Array(65).fill(agentId),
          }),
        ),
      ).toThrow();
    } finally {
      store.close();
    }
  });
});

test("chat paging respects complete UTF-8 byte bounded items and exclusive cursors", async () => {
  await fixture(async (context) => {
    const { api, stateDir, file } = context;
    initializeChannelFixture(context);
    const store = api.openStore({ role: "gateway", stateDir });
    store.transaction((tx) => tx.initializeChannels());
    store.transaction((tx) => tx.createChannel({ id: "alpha", enabled: true }));
    store.close();
    const db = new DatabaseSync(file);
    const channelOperations = (await import("../packages/process-storage/src/channels.ts"))
      .channelOperations;
    const chatInsert = db.prepare("INSERT INTO channel_chats (channel_id, id) VALUES ('alpha', ?)");
    const agentInsert = db.prepare(
      "INSERT INTO agents (id, spki_sha256, certificate_pem, created_at, certificate_fingerprint) VALUES (?, ?, ?, 1, ?)",
    );
    const grantInsert = db.prepare(
      "INSERT INTO channel_grants (channel_id, chat_id, agent_id) VALUES ('alpha', ?, ?)",
    );
    const agents = Array.from(
      { length: 64 },
      (_, n) => `00000000-0000-4000-8000-${(n + 1).toString().padStart(12, "0")}`,
    );
    const chats = Array.from(
      { length: 100 },
      (_, n) => `a${n.toString().padStart(3, "0")}${"z".repeat(124)}`,
    );
    db.exec("BEGIN IMMEDIATE");
    for (const id of agents)
      agentInsert.run(
        id,
        "0".repeat(64),
        "synthetic",
        createHash("sha256").update(id).digest("hex"),
      );
    for (const chat of chats) {
      chatInsert.run(chat);
      for (const id of agents) grantInsert.run(chat, id);
    }
    db.exec("COMMIT");
    const operations = channelOperations(db);
    const seen = [];
    let after = null;
    do {
      const page = operations.pageChats({ channelId: "alpha", after, limit: 100 });
      expect(Buffer.byteLength(JSON.stringify(page))).toBeLessThanOrEqual(128 * 1024);
      expect(page.items.length).toBeGreaterThan(0);
      for (const item of page.items) {
        expect(item.agentIds).toEqual(agents);
        seen.push(item.id);
      }
      after = page.nextAfter;
    } while (after !== null);
    expect(seen).toEqual(chats);
    db.close();
  });
});
