const { registerHooks } = require("node:module");
const http = require("node:http");
if (process.env.OBSERVE_PACKAGED_STORAGE === "1") {
  const getBuiltinModule = Reflect.get(process, "getBuiltinModule");
  let observed = false;
  process.getBuiltinModule = function (name) {
    // The bundle has multiple SQLite consumers; observe the first lazy storage load.
    if (name === "node:sqlite" && !observed) {
      observed = true;
      process.send?.({ administrative: "storage" });
    }
    return getBuiltinModule.call(this, name);
  };
} else {
  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (
        specifier === "@agent-gateway/process-storage" ||
        (specifier === "./index.ts" && context.parentURL?.includes("process-storage"))
      )
        process.send?.({ administrative: "storage" });
      return nextResolve(specifier, context);
    },
  });
}
const listen = Reflect.get(http.Server.prototype, "listen");
http.Server.prototype.listen = function (...args) {
  process.send?.({ administrative: "listen" });
  return listen.apply(this, args);
};
