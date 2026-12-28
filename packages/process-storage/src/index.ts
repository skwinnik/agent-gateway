import type { DatabaseSync } from "node:sqlite";
import { openDatabase } from "./sqlite.ts";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import { openSync, constants } from "node:fs";
import { applicationId, schema, validate } from "./schema.ts";
import {
  location,
  inventory,
  preflight,
  identity,
  same,
  unlocked,
  flush,
  syncAndClose,
  checkCapacity,
} from "./location.ts";

import { createTransactions } from "./transaction.ts";
import { registryOperations } from "./registry.ts";
import { migrateGatewayReplay, replayOperations } from "./replay.ts";
import { hostOperations } from "./host-identity.ts";
import { channelOperations } from "./channels.ts";
import type { StorageRole, StorageMetadata } from "./types.ts";

function checkRole(role: unknown): asserts role is StorageRole {
  if (role !== "gateway" && role !== "agent-host" && role !== "telegram")
    throw new Error("Unsupported storage role");
}
export function inspectStore({
  role,
  stateDir,
}: {
  role: unknown;
  stateDir: string;
}): StorageMetadata {
  checkRole(role);
  return preflight(stateDir, role).metadata;
}
export function openStore({
  role,
  stateDir,
  create = false,
}: {
  role: unknown;
  stateDir: string;
  create?: boolean;
}) {
  checkRole(role);
  if (typeof create !== "boolean") throw new Error("Invalid create option");
  const file = location(stateDir, create);
  let created = false;
  let before = inventory(file);
  if (!before[0]) {
    if (before.some(Boolean)) throw new Error("Orphan storage sidecars");
    if (!create) throw new Error("Storage missing");
    // The directory may remain after a failed or interrupted initializer.
    // Every contender must persist its entry before exposing a new database.
    flush(dirname(stateDir));
    checkCapacity(stateDir, before);
    const fd = openSync(
      file,
      constants.O_CREAT | constants.O_EXCL | constants.O_RDWR | constants.O_NOFOLLOW,
      0o600,
    );
    syncAndClose(fd);
    created = true;
    before = inventory(file);
  }
  const inspected = created ? null : preflight(stateDir, role);
  location(stateDir);
  const current = inventory(file);
  if (!same(current, inspected?.files ?? before)) throw new Error("Storage identity changed");
  unlocked(current);
  let db: DatabaseSync | undefined;
  try {
    const openedDb = openDatabase(file, { timeout: 0 });
    db = openedDb;
    db.exec("PRAGMA busy_timeout=0; PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL");
    const mode = db
      .prepare(created ? "PRAGMA journal_mode=WAL" : "PRAGMA journal_mode")
      .get()?.journal_mode;
    const synchronous = db.prepare("PRAGMA synchronous").get()?.synchronous;
    if (mode !== "wal" || synchronous !== 2) throw new Error("WAL/FULL unavailable");
    db.exec("BEGIN IMMEDIATE");
    location(stateDir);
    if (!identity(current[0], inventory(file)[0])) throw new Error("Storage file identity changed");
    if (created) {
      db.exec(`PRAGMA application_id=${applicationId}; PRAGMA user_version=1; ${schema}`);
      db.prepare("INSERT INTO storage_metadata VALUES (1, ?, 1, ?, ?, 0)").run(
        "agent-gateway-process-storage",
        role,
        randomUUID(),
      );
    } else {
      const actual = validate(db, role);
      if (!inspected || !same(actual, inspected.metadata))
        throw new Error("Storage metadata identity changed");
      if (role === "gateway" && actual.schemaVersion === 2) migrateGatewayReplay(db);
    }
    db.prepare("UPDATE storage_metadata SET generation=generation+1 WHERE singleton=1").run();
    validate(db, role);
    db.exec("COMMIT");
    inventory(file);
    // Repeat after every commit, including retries of an uncertain init.
    flush(stateDir);
    checkCapacity(stateDir, inventory(file));
    const engine = createTransactions(openedDb, {
      ...registryOperations(openedDb),
      ...replayOperations(openedDb),
      ...hostOperations(openedDb),
      ...channelOperations(openedDb),
      metadata: () => validate(openedDb, role),
      advanceGeneration: () => {
        openedDb
          .prepare("UPDATE storage_metadata SET generation=generation+1 WHERE singleton=1")
          .run();
        return validate(openedDb, role);
      },
    });
    return Object.freeze({
      get metadata() {
        return Object.freeze({ ...engine.transaction((tx) => tx.metadata()), synchronous });
      },
      transaction: engine.transaction,
      close: engine.close,
    });
  } catch (error) {
    if (db) {
      try {
        if (db.isTransaction) db.exec("ROLLBACK");
      } catch {
        /* Preserve original failure. */
      }
      try {
        db.close();
      } catch {
        /* No handle escapes. */
      }
    }
    throw error;
  }
}
