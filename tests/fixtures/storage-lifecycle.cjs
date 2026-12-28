const fs = require("node:fs");
const path = require("node:path");
const sqlite = require("node:sqlite");
const { DatabaseSync } = sqlite;
const { syncBuiltinESMExports } = require("node:module");
const http = require("node:http");
const record = (event) => fs.appendFileSync(process.env.STORAGE_EVENTS, event + "\n");
if (process.env.STOP_DURING_IMPORT) {
  const on = Reflect.get(process, "on");
  process.on = function (event, listener) {
    const result = on.call(this, event, listener);
    if (event === "SIGINT") {
      process.on = on;
      // Run after startup reaches its import await, before that import resolves.
      queueMicrotask(() => {
        record("import-stop");
        process.emit(process.env.STOP_DURING_IMPORT);
        record(
          `signal-listeners:${process.listenerCount("SIGINT") + process.listenerCount("SIGTERM")}`,
        );
      });
    }
    return result;
  };
}
const connections = new WeakMap();
const stateDir = path.join(path.dirname(process.env.STORAGE_EVENTS), "state");
const database = path.join(stateDir, "state.sqlite");
sqlite.DatabaseSync = new Proxy(DatabaseSync, {
  construct(target, args, newTarget) {
    const connection = Reflect.construct(target, args, newTarget);
    const [file, options] = args;
    if (file === database && options?.readOnly !== true) {
      connections.set(connection, "writer");
    } else if (
      typeof file === "string" &&
      path.dirname(path.dirname(file)) === stateDir &&
      path.basename(path.dirname(file)).startsWith(".storage-inspect-") &&
      path.basename(file) === "state.sqlite" &&
      options?.readOnly === true
    ) {
      connections.set(connection, "reader");
    } else if (file !== ":memory:") {
      record("unexpected-database-open");
    }
    return connection;
  },
});
const close = Reflect.get(DatabaseSync.prototype, "close");
DatabaseSync.prototype.close = function () {
  const kind = connections.get(this);
  if (!kind) return close.call(this);
  record(`${kind}-close-attempt`);
  close.call(this);
  record(`${kind}-closed`);
  if (process.env.FAIL_CLOSE && kind === "writer")
    throw new Error("Synthetic private close failure");
};
const exec = Reflect.get(DatabaseSync.prototype, "exec");
DatabaseSync.prototype.exec = function (sql) {
  const result = exec.call(this, sql);
  if (sql === "COMMIT" && connections.get(this) === "writer") record("committed");
  return result;
};
if (process.env.STARTUP_SIGNAL) {
  const createServer = http.createServer;
  http.createServer = function (...args) {
    const server = createServer.apply(this, args);
    record(`startup-signal:${process.env.STARTUP_SIGNAL}`);
    process.kill(process.pid, process.env.STARTUP_SIGNAL);
    return server;
  };
}
const listen = Reflect.get(http.Server.prototype, "listen");
http.Server.prototype.listen = function (...args) {
  this.once("listening", () => {
    record("ready");
    if (process.env.NORMAL_CLOSE) this.close();
  });
  return listen.apply(this, args);
};
if (process.env.FAIL_LISTEN)
  http.Server.prototype.listen = function () {
    throw new Error("Synthetic private listen failure");
  };
if (process.env.FAIL_CREATE_SERVER)
  http.createServer = function () {
    throw new Error("Synthetic private startup failure");
  };
syncBuiltinESMExports();
