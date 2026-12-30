#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { createServer } from "node:https";
import { join } from "node:path";
import { userInfo } from "node:os";
import { parseArgs } from "node:util";
import { version } from "../package.json";
import { administer, command } from "./admin";
import { attach } from "./endpoint";

const dir = join(userInfo().homedir, ".agent-gateway-server");
const [action, ...args] = process.argv.slice(2);
try {
  if (action === "serve") {
    const { values } = parseArgs({
      args,
      options: {
        url: { type: "string" },
        cert: { type: "string" },
        key: { type: "string" },
        port: { type: "string", default: "8443" },
        host: { type: "string", default: "127.0.0.1" },
      },
    });
    const url = values.url ?? "";
    const port = Number(values.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535 || !values.host)
      throw Error("Invalid listener");
    const server = createServer(
      { cert: readFileSync(values.cert ?? ""), key: readFileSync(values.key ?? "") },
      (_, res) => res.writeHead(404).end(),
    );
    let connections: ReturnType<typeof attach>;
    const admin = await administer(dir, url, (id) => connections.online(id));
    connections = attach(server, new URL(url).pathname, admin.store);
    function close() {
      connections.close();
      server.close();
      admin.close();
    }
    process.once("SIGTERM", close);
    process.once("SIGINT", close);
    server.on("error", () => {
      console.error("Gateway listener failed.");
      process.exitCode = 1;
      close();
    });
    server.listen(port, values.host, () => console.log("Gateway ready."));
  } else if (action === "--version") console.log(version);
  else if (!action || action === "--help") {
    console.log(
      "gateway serve --url <wss-url> --cert <pem> --key <pem> [--host 127.0.0.1] [--port 8443]\ngateway create <name> run|setup\ngateway reconnect <id> run|setup\ngateway status|revoke <id>",
    );
  } else console.log(await command(dir, [action, ...args]));
} catch {
  console.error(
    "Gateway operation failed. Check gateway availability, account, daemon ID and --help.",
  );
  process.exitCode = 1;
}
