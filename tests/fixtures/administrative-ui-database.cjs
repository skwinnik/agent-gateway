// Test-only observation of real SQLite calls. Never report SQL, rows or paths.
const sqlite = require("node:sqlite");
const { syncBuiltinESMExports } = require("node:module");
const counts = { database: 0, statement: 0 };
const NativeDatabase = sqlite.DatabaseSync;
const seed = new NativeDatabase(":memory:");
const statementPrototype = Object.getPrototypeOf(seed.prepare("SELECT 1"));
seed.close();
function observe(prototype, counter) {
  for (const name of Object.getOwnPropertyNames(prototype)) {
    const descriptor = Object.getOwnPropertyDescriptor(prototype, name);
    if (name === "constructor") continue;
    if (descriptor.get) {
      const read = (receiver) => descriptor.get.call(receiver);
      Object.defineProperty(prototype, name, {
        ...descriptor,
        get() {
          counts[counter]++;
          return read(this);
        },
      });
      continue;
    }
    if (typeof descriptor.value !== "function") continue;
    const operation = descriptor.value;
    Object.defineProperty(prototype, name, {
      ...descriptor,
      value: function (...args) {
        counts[counter]++;
        return Reflect.apply(operation, this, args);
      },
    });
  }
}
observe(NativeDatabase.prototype, "database");
observe(statementPrototype, "statement");
sqlite.DatabaseSync = new Proxy(NativeDatabase, {
  construct(target, args, newTarget) {
    counts.database++;
    return Reflect.construct(target, args, newTarget);
  },
});
syncBuiltinESMExports();
process.on("message", (message) => {
  if (message.administrative !== "ui-database") return;
  let ok = true;
  if (message.action === "positive-control") {
    let db;
    try {
      db = new sqlite.DatabaseSync(":memory:");
      db.exec("CREATE TABLE fixture (value INTEGER)");
      db.prepare("INSERT INTO fixture VALUES (?)").run(7);
      ok = db.prepare("SELECT value FROM fixture").get().value === 7;
    } catch {
      ok = false;
    } finally {
      db?.close();
    }
  }
  process.send?.({
    administrative: "ui-database-result",
    id: message.id,
    ok,
    counts: { ...counts },
  });
});
process.channel?.unref();
