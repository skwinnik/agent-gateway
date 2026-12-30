#!/usr/bin/env node
import { join } from "node:path";
import { userInfo } from "node:os";
import { version } from "../package.json";
import { command } from "./admin";
import { ListenerError, options, serve } from "./serve";

const dir = join(userInfo().homedir, ".agent-gateway-server");
const [action, ...args] = process.argv.slice(2);
try {
  if (action === "serve") {
    const { close } = await serve(dir, options(args));
    function stop() {
      process.off("SIGTERM", stop);
      process.off("SIGINT", stop);
      close();
    }
    process.once("SIGTERM", stop);
    process.once("SIGINT", stop);
    console.log("Gateway ready.");
  } else if (action === "--version") console.log(version);
  else if (!action || action === "--help") {
    console.log(
      "gateway serve --url <wss-url> --cert <pem> --key <pem> [--host 127.0.0.1] [--port 8443] [--management-host 127.0.0.1] [--management-port 8080] [--dev]\n  Management has no login. Access permits software execution as connected daemon accounts.\n  --dev generates commands for the local daemon build in this checkout.\ngateway create <name> run|setup\ngateway reconnect <id> run|setup\ngateway status|revoke <id>",
    );
  } else console.log(await command(dir, [action, ...args]));
} catch (error) {
  console.error(
    error instanceof ListenerError
      ? error.message
      : "Gateway operation failed. Check gateway availability, account, daemon ID and --help.",
  );
  process.exitCode = 1;
}
