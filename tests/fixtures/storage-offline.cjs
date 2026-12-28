const { registerHooks, syncBuiltinESMExports } = require("node:module");
if (!process.env.ALLOW_NETWORK) {
  const net = require("node:net");
  net.Socket.prototype.connect = function () {
    process.stderr.write("NETWORK_FORBIDDEN\n");
    throw new Error("Network forbidden");
  };
  syncBuiltinESMExports();
}
if (process.env.FORBID_SQLITE) {
  registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "node:sqlite") throw new Error("SQLITE_FORBIDDEN");
      return next(specifier, context);
    },
  });
  const original = Reflect.get(process, "getBuiltinModule");
  process.getBuiltinModule = function (name) {
    if (name === "node:sqlite" || name === "sqlite") throw new Error("SQLITE_FORBIDDEN");
    return original.call(this, name);
  };
}
