import { createServer } from "node:http";
import { isIP } from "node:net";
import { HEALTH_PATH, HEALTH_BODY, REVISION_PATH, isRevision } from "@agent-gateway/gateway-probes";
import { storageCommand, validStateDir } from "@agent-gateway/process-storage/command";
import { gatewayResources } from "@agent-gateway/admin-ui";
import { createAdministrativeCoordinator } from "./administrative-coordinator.mjs";
import { isAdministrativeIssuer } from "./administrative-transport.mjs";

function dnsName(value) {
  return (
    value.length <= 253 &&
    !/[^a-z0-9.-]/i.test(value) &&
    isIP(value) === 0 &&
    value.split(".").every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
  );
}
function administrativeConfiguration() {
  const names = [
    "GATEWAY_ADMIN_HOST",
    "GATEWAY_ACCESS_ISSUER",
    "GATEWAY_ACCESS_AUD",
    "GATEWAY_ADMIN_EMAIL",
  ];
  const values = names.map((name) => process.env[name]);
  if (values.every((value) => value === undefined)) return null;
  if (!values.every((value) => typeof value === "string" && value.length && value.trim() === value))
    return false;
  const [host, issuer, audience, email] = values;
  const parts = email.split("@");
  if (
    host !== host.toLowerCase() ||
    !dnsName(host) ||
    !isAdministrativeIssuer(issuer) ||
    !/^[a-f0-9]{64}$/.test(audience) ||
    email.length > 254 ||
    !/^[\x21-\x7e]+$/.test(email) ||
    parts.length !== 2 ||
    parts[0].length > 64 ||
    !parts[0].split(".").every((atom) => /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+$/i.test(atom)) ||
    !dnsName(parts[1])
  )
    return false;
  return { host, issuer, audience, email };
}
const administrativePaths = new Set([...Object.keys(gatewayResources), "/api/admin/status"]);
function rawField(request, name) {
  let value;
  let count = 0;
  for (let i = 0; i < request.rawHeaders.length; i += 2) {
    if (request.rawHeaders[i].toLowerCase() === name) {
      count++;
      value = request.rawHeaders[i + 1];
    }
  }
  return count === 1 && !value.includes(",") ? value : undefined;
}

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
  const administrative = administrativeConfiguration();
  if (administrative === false) {
    console.error("gateway: administrative configuration invalid");
    process.exitCode = 1;
  } else {
    let store;
    let server;
    let coordinator;
    const connections = new WeakMap();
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
      coordinator?.shutdown();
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
        coordinator?.shutdown();
        server.closeAllConnections();
      } else finish();
    };
    for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, shutdown);
    try {
      coordinator = administrative ? createAdministrativeCoordinator(administrative) : null;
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
        const statusResource = Object.freeze({
          contentType: "application/json; charset=utf-8",
          body: JSON.stringify({ revision, storageMode: store ? "configured" : "diskless" }),
        });
        server = createServer(async (request, response) => {
          if (stopping) {
            response.destroy();
            return;
          }
          response.setHeader("Content-Type", "text/plain; charset=utf-8");
          if (request.method === "GET" && request.url === HEALTH_PATH) response.end(HEALTH_BODY);
          else if (request.method === "GET" && request.url === REVISION_PATH)
            response.end(revision);
          else {
            if (request.method !== "GET" || !administrativePaths.has(request.url)) {
              response.statusCode = 404;
              response.end();
              return;
            }
            response.setHeader("Cache-Control", "no-store");
            if (!administrative || rawField(request, "host") !== administrative.host) {
              response.statusCode = 404;
              response.end();
              return;
            }
            const token = rawField(request, "cf-access-jwt-assertion");
            const controller = new AbortController();
            const disconnect = () => controller.abort();
            response.once("close", disconnect);
            // Node only closes the current response on a disconnected socket;
            // queued pipelined responses must also cancel their own waiters.
            const signal = AbortSignal.any([
              controller.signal,
              connections.get(request.socket).signal,
            ]);
            let verified = null;
            if (token) {
              try {
                verified = await coordinator.verify(token, signal);
              } catch {
                // Verification failures disclose no upstream details.
              }
            }
            response.removeListener("close", disconnect);
            if (stopping || signal.aborted || response.destroyed || response.writableEnded) return;
            const resource =
              request.url === "/api/admin/status" ? statusResource : gatewayResources[request.url];
            if (verified?.isCurrent() !== true) {
              response.statusCode = 403;
              response.end();
              return;
            }
            response.setHeader("Content-Type", resource.contentType);
            response.end(resource.body);
          }
        });
        server.on("connection", (socket) => {
          const controller = new AbortController();
          connections.set(socket, controller);
          socket.once("close", () => controller.abort());
        });
        // Preserve the parser byte cap while retaining every raw header field.
        server.maxHeadersCount = 0;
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
}
