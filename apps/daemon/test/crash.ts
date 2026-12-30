import { createServer } from "node:net";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
const dir = process.argv[2];
const db = new DatabaseSync(join(dir, "runtime.lock"));
db.exec("BEGIN EXCLUSIVE");
createServer().listen(join(dir, "status.sock"), () => process.send?.("ready"));
