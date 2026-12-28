import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { migrateGatewayReplay } from "./replay.ts";

const [stateDir, stage] = process.argv.slice(2);
if (!stateDir || !["before", "after", "ack"].includes(stage ?? "")) process.exit(2);
const db = new DatabaseSync(join(stateDir, "state.sqlite"));
db.exec("BEGIN IMMEDIATE");
migrateGatewayReplay(db);
if (stage === "before") process.kill(process.pid, "SIGKILL");
db.exec("COMMIT");
if (stage === "ack") process.stdout.write("ack", () => process.kill(process.pid, "SIGKILL"));
else process.kill(process.pid, "SIGKILL");
