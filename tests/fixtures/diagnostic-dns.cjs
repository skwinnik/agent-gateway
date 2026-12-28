const dns = require("node:dns");
const childProcess = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { syncBuiltinESMExports } = require("node:module");

const directory = process.env.TEST_DNS_DIR;
if (!directory) throw new Error("Missing controlled DNS directory");
if (process.env.AGENT_GATEWAY_LOOKUP_CHILD === "1") {
  dns.lookup = (hostname, options, callback) => {
    if (typeof options === "function") callback = options;
    fs.appendFileSync(
      path.join(directory, "lookups.jsonl"),
      JSON.stringify({ pid: process.pid, hostname }) + "\n",
    );
    fs.open(path.join(directory, "lookup.fifo"), "r", (error, fd) => {
      if (fd !== undefined) fs.closeSync(fd);
      callback(
        error || Object.assign(new Error("Synthetic lookup failure"), { code: "ENOTFOUND" }),
      );
    });
  };
} else {
  const original = childProcess.spawn;
  childProcess.spawn = function (file, args, options) {
    const entry = path.resolve(__dirname, "../../packages/gateway-probes/src/dns-entry.ts");
    if (
      file !== process.execPath ||
      !Array.isArray(args) ||
      args.length !== 1 ||
      ![entry, process.argv[1]].includes(args[0]) ||
      options?.env?.AGENT_GATEWAY_LOOKUP_CHILD !== "1" ||
      JSON.stringify(options.stdio) !== JSON.stringify(["ignore", "ignore", "ignore", "ipc"])
    )
      throw new Error("Unexpected child command");
    return original(file, args, {
      ...options,
      env: { ...options.env, TEST_DNS_DIR: directory, NODE_OPTIONS: process.env.NODE_OPTIONS },
    });
  };
}
syncBuiltinESMExports();
