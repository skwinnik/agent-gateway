import type { DatabaseSync as Database } from "node:sqlite";

export function openDatabase(
  path: string,
  options: { readOnly?: boolean; timeout: number },
): Database {
  const sqlite = process.getBuiltinModule("node:sqlite");
  return new sqlite.DatabaseSync(path, options);
}
