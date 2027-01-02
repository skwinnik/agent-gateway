import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { distinctHeaders, piSettings, type ProviderAuth } from "@agent-gateway/protocol";
import type {
  NewProvider,
  EditProvider,
  NewKey,
  EditKey,
  Provider,
  ProviderKey,
  ModelSelection,
} from "./provider-contract";
import { HistoryError, type History } from "./history";
import { Vault } from "./vault";

export function migrateProviders(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS providers (
    providerId TEXT PRIMARY KEY, name TEXT NOT NULL, baseUrl TEXT NOT NULL, auth TEXT NOT NULL,
    headers TEXT NOT NULL, generation INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS providerKeys (
    keyId TEXT PRIMARY KEY, providerId TEXT NOT NULL REFERENCES providers ON DELETE CASCADE,
    name TEXT NOT NULL, secret TEXT NOT NULL, generation INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX IF NOT EXISTS keys_by_provider ON providerKeys(providerId);`);
  for (const [table, column] of [
    ["agents", "modelSelection"],
    ["agents", "instructions"],
    ["conversations", "instructions"],
  ]) {
    if (!db.prepare("SELECT 1 FROM pragma_table_info(?) WHERE name=?").get(table, column))
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} TEXT`);
  }
}

type Secret = { secret: string; generation: number };
type Header = Secret & { name: string };
type Stored = Omit<Provider, "headers"> & { headers: Header[]; generation: number };
type Key = Omit<ProviderKey, "hasValue"> & Secret;

function binding(providerId: string, kind: "header" | "key", id: string, generation: number) {
  return JSON.stringify([providerId, kind, id.toLowerCase(), generation]);
}

export class Providers {
  private vault: Vault;
  constructor(
    private db: DatabaseSync,
    private history: History,
    path: string | null,
  ) {
    this.vault = new Vault(path, "provider_key_unavailable");
  }
  private read(providerId: string): Stored {
    const row = this.db.prepare("SELECT * FROM providers WHERE providerId=?").get(providerId);
    if (!row) throw new HistoryError("provider_not_found");
    return {
      ...row,
      auth: JSON.parse(String(row.auth)),
      headers: JSON.parse(String(row.headers)),
    } as Stored;
  }
  get(providerId: string): Provider {
    const { name, baseUrl, auth, headers } = this.read(providerId);
    return {
      providerId,
      name,
      baseUrl,
      auth,
      headers: headers.map((h) => ({ name: h.name, hasValue: true })),
    };
  }
  list() {
    return this.db
      .prepare("SELECT providerId FROM providers ORDER BY rowid")
      .all()
      .map((row) => this.get(String(row.providerId)));
  }
  private key(providerId: string, keyId: string) {
    const row = this.db
      .prepare("SELECT * FROM providerKeys WHERE providerId=? AND keyId=?")
      .get(providerId, keyId) as Key | undefined;
    if (!row) throw new HistoryError("provider_key_not_found");
    return row;
  }
  getKey(providerId: string, keyId: string): ProviderKey {
    this.read(providerId);
    const { name } = this.key(providerId, keyId);
    return { providerId, keyId, name, hasValue: true };
  }
  keys(providerId: string): ProviderKey[] {
    this.read(providerId);
    return this.db
      .prepare("SELECT keyId,name FROM providerKeys WHERE providerId=? ORDER BY rowid")
      .all(providerId)
      .map((row) => ({
        providerId,
        keyId: String(row.keyId),
        name: String(row.name),
        hasValue: true,
      }));
  }
  private references(id: string, keyId?: string) {
    return !!this.db
      .prepare(`SELECT 1 FROM agents WHERE deletedAt IS NULL AND json_extract(modelSelection,'$.providerId')=?
      AND (? IS NULL OR json_extract(modelSelection,'$.keyId')=?) LIMIT 1`)
      .get(id, keyId ?? null, keyId ?? null);
  }
  private seal(value: string, scope: string) {
    const existing = this.db
      .prepare(
        "SELECT 1 FROM providerKeys UNION ALL SELECT 1 FROM providers WHERE headers!='[]' LIMIT 1",
      )
      .get();
    return this.vault.seal(value, scope, !existing);
  }
  private headers(
    id: string,
    auth: ProviderAuth,
    generation: number,
    input: NonNullable<EditProvider["headers"]>,
    prior: Header[],
    retarget: boolean,
  ) {
    if (!distinctHeaders({ auth, headers: input })) throw new HistoryError("invalid_request");
    return input.map(({ name, value }) => {
      if (value === undefined) {
        if (retarget) throw new HistoryError("provider_reentry_required");
        const old = prior.find((h) => h.name.toLowerCase() === name.toLowerCase());
        if (!old) throw new HistoryError("invalid_request");
        return { ...old, name };
      }
      return {
        name,
        generation,
        secret: this.seal(value, binding(id, "header", name, generation)),
      };
    });
  }
  create(input: NewProvider) {
    return this.history.transaction(() => {
      const id = randomUUID();
      const headers = this.headers(id, input.auth, 1, input.headers ?? [], [], false);
      this.db
        .prepare("INSERT INTO providers VALUES(?,?,?,?,?,1)")
        .run(id, input.name, input.baseUrl, JSON.stringify(input.auth), JSON.stringify(headers));
      return this.get(id);
    });
  }
  edit(id: string, input: EditProvider) {
    return this.history.transaction(() => {
      const previous = this.read(id);
      const auth = input.auth ?? previous.auth;
      if ((auth.mode === "none") !== (previous.auth.mode === "none") && this.references(id))
        throw new HistoryError("provider_in_use");
      const baseUrl = input.baseUrl ?? previous.baseUrl;
      const retarget = baseUrl !== previous.baseUrl;
      const generation = previous.generation + 1;
      const headers = this.headers(
        id,
        auth,
        generation,
        input.headers ?? previous.headers,
        previous.headers,
        retarget,
      );
      if (retarget) {
        const replacements = new Map(input.replacements?.map((r) => [r.keyId, r.secret]));
        const keys = this.keys(id);
        if (
          replacements.size !== keys.length ||
          replacements.size !== (input.replacements?.length ?? 0)
        )
          throw new HistoryError("provider_reentry_required");
        for (const { keyId } of keys) {
          const secret = replacements.get(keyId);
          if (!secret) throw new HistoryError("provider_reentry_required");
          this.rotate(this.key(id, keyId), { secret });
        }
      } else if (input.replacements) throw new HistoryError("invalid_request");
      this.db
        .prepare(
          "UPDATE providers SET name=?,baseUrl=?,auth=?,headers=?,generation=? WHERE providerId=?",
        )
        .run(
          input.name ?? previous.name,
          baseUrl,
          JSON.stringify(auth),
          JSON.stringify(headers),
          generation,
          id,
        );
      return this.get(id);
    });
  }
  remove(id: string) {
    this.history.transaction(() => {
      this.read(id);
      if (this.references(id)) throw new HistoryError("provider_in_use");
      this.db.prepare("DELETE FROM providerKeys WHERE providerId=?").run(id);
      this.db.prepare("DELETE FROM providers WHERE providerId=?").run(id);
    });
  }
  createKey(id: string, input: NewKey) {
    return this.history.transaction(() => {
      this.read(id);
      const keyId = randomUUID();
      this.db
        .prepare("INSERT INTO providerKeys VALUES(?,?,?,?,1)")
        .run(keyId, id, input.name, this.seal(input.secret, binding(id, "key", keyId, 1)));
      return this.getKey(id, keyId);
    });
  }
  private rotate(key: Key, input: EditKey) {
    const generation = key.generation + Number(input.secret !== undefined);
    const secret =
      input.secret === undefined
        ? key.secret
        : this.seal(input.secret, binding(key.providerId, "key", key.keyId, generation));
    this.db
      .prepare("UPDATE providerKeys SET name=?,secret=?,generation=? WHERE keyId=?")
      .run(input.name ?? key.name, secret, generation, key.keyId);
  }
  editKey(id: string, keyId: string, input: EditKey) {
    return this.history.transaction(() => {
      this.read(id);
      this.rotate(this.key(id, keyId), input);
      return this.getKey(id, keyId);
    });
  }
  removeKey(id: string, keyId: string) {
    this.history.transaction(() => {
      this.getKey(id, keyId);
      if (this.references(id, keyId)) throw new HistoryError("provider_in_use");
      this.db.prepare("DELETE FROM providerKeys WHERE keyId=?").run(keyId);
    });
  }
  validate({ providerId, keyId }: Pick<ModelSelection, "providerId" | "keyId">) {
    const provider = this.read(providerId);
    if ((provider.auth.mode === "none") !== (keyId === null))
      throw new HistoryError("invalid_request");
    if (keyId) this.key(providerId, keyId);
  }
  private settings(id: string, keyId: string | null) {
    const { baseUrl, auth, headers, generation } = this.read(id);
    const key = keyId ? this.key(id, keyId) : null;
    return {
      generation,
      keyGeneration: key?.generation,
      settings: {
        baseUrl,
        auth,
        key: key
          ? this.vault.open(key.secret, binding(id, "key", key.keyId, key.generation))
          : null,
        headers: headers.map((h) => ({
          name: h.name,
          value: this.vault.open(h.secret, binding(id, "header", h.name, h.generation)),
        })),
      },
    };
  }
  lookup(providerId: string, keyId: string | null) {
    return this.settings(providerId, keyId).settings;
  }
  resolve({ providerId: id, keyId, model }: ModelSelection) {
    const { generation, keyGeneration, settings } = this.settings(id, keyId);
    const version = createHash("sha256")
      .update(JSON.stringify([id, generation, keyId, keyGeneration, model]))
      .digest("hex");
    const result = piSettings.safeParse({ ...settings, model, version });
    if (!result.success) throw new HistoryError("invalid_request");
    return result.data;
  }
}
