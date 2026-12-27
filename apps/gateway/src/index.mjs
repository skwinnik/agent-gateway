import { createServer } from "node:http";
import { HEALTH_PATH, HEALTH_BODY, REVISION_PATH, isRevision } from "@agent-gateway/gateway-probes";
import { storageCommand, validStateDir } from "@agent-gateway/process-storage/command";

const revision = __GATEWAY_REVISION__;
if (!isRevision(revision)) {
  throw new Error("Invalid baked revision");
}
const args = process.argv.slice(2);
if (args[0] === "storage") {
  process.exitCode = await storageCommand("gateway", args);
} else if (args.length === 1 && args[0] === "--help") {
  console.log(
    "gateway\nUsage: [--state-dir <absolute-directory>]\n       storage <init|status> --state-dir <absolute-directory>",
  );
} else if (
  args.length !== 0 &&
  !(args.length === 2 && args[0] === "--state-dir" && validStateDir(args[1]))
) {
  console.error("Invalid arguments. Usage: gateway [--state-dir <absolute-directory>]");
  process.exitCode = 1;
} else {
  let store;
  let server;
  let finished = false;
  let stopping = false;
  let exitCode = 0;
  const finish = () => {
    if (finished) {
      process.exitCode = exitCode;
      return;
    }
    finished = true;
    stopping = true;
    try {
      store?.close();
    } catch {
      console.error("gateway: storage cleanup failed");
      exitCode = 1;
    }
    for (const signal of ["SIGINT", "SIGTERM"]) process.removeListener(signal, shutdown);
    process.exitCode = exitCode;
  };
  const shutdown = () => {
    if (stopping) return;
    stopping = true;
    if (server) {
      server.close(finish);
      server.closeAllConnections();
    } else finish();
  };
  for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, shutdown);
  try {
    if (args.length) {
      try {
        const { openStore } = await import("@agent-gateway/process-storage");
        if (!stopping) store = openStore({ role: "gateway", stateDir: args[1] });
      } catch {
        console.error("gateway: storage unavailable");
        exitCode = 1;
      }
    }
    if (exitCode || stopping) finish();
    else {
      server = createServer((request, response) => {
        response.setHeader("Content-Type", "text/plain; charset=utf-8");
        if (request.method === "GET" && request.url === HEALTH_PATH) response.end(HEALTH_BODY);
        else if (request.method === "GET" && request.url === REVISION_PATH) response.end(revision);
        else {
          response.statusCode = 404;
          response.end();
        }
      });
      server.once("close", finish);
      server.once("error", () => {
        console.error("gateway: listener unavailable");
        exitCode = 1;
        shutdown();
      });
      server.listen(8080, "0.0.0.0");
    }
  } catch {
    console.error("gateway: startup failed");
    exitCode = 1;
    shutdown();
  }
}
