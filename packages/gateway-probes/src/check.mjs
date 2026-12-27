import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { execFile } from "node:child_process";
import { HEALTH_PATH, HEALTH_BODY, REVISION_PATH, isRevision } from "./index.mjs";

export function parseOrigin(raw) {
  // Check spelling before URL parsing can remove delimiters or normalize paths.
  if (
    typeof raw !== "string" ||
    raw.split("").some((char) => char.charCodeAt(0) < 33 || char.charCodeAt(0) === 127) ||
    !/^https?:\/\/[^/?#@\\\s]+\/?$/.test(raw)
  ) {
    throw new Error("Expected a bare HTTP(S) origin");
  }
  const url = new URL(raw);
  if (
    !url.hostname ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    raw.replace(/\/$/, "").endsWith(":")
  ) {
    throw new Error("Expected a bare HTTP(S) origin");
  }
  return url.origin;
}

// Reserve time for timer scheduling, cancellation and CLI exit inside the hard budget.
const CHECK_BUDGET_MS = 5000;
const SHUTDOWN_MARGIN_MS = 150;
class ProbeError extends Error {}

// Keep system lookup (including hosts files) outside the CLI's libuv pool so
// cancellation can kill a blocked native lookup. Hostnames/options are argv data.
const LOOKUP_SCRIPT = `
const { lookup } = require("node:dns");
lookup(process.argv[1], JSON.parse(process.argv[2]), (error, address, family) => {
  if (error) process.exitCode = 1;
  else process.stdout.write(JSON.stringify([address, family]));
});
`;

export async function checkGateway(origin) {
  const started = performance.now();
  const controller = new AbortController();
  const deadline = () => {
    if (
      controller.signal.aborted ||
      performance.now() - started >= CHECK_BUDGET_MS - SHUTDOWN_MARGIN_MS
    )
      throw new ProbeError("deadline");
  };
  const timer = setTimeout(() => controller.abort(), CHECK_BUDGET_MS - SHUTDOWN_MARGIN_MS);
  // HTTP(S) invokes lookup only for non-IP hosts, retaining its original URL,
  // Host header, TLS server name and address selection options.
  const lookup = (hostname, options, callback) => {
    execFile(
      process.execPath,
      ["--input-type=commonjs", "-e", LOOKUP_SCRIPT, "--", hostname, JSON.stringify(options)],
      { signal: controller.signal, killSignal: "SIGKILL", maxBuffer: 64 * 1024 },
      (error, stdout) => {
        if (error) {
          callback(error);
          return;
        }
        let result;
        try {
          result = JSON.parse(stdout);
        } catch (error) {
          callback(error);
          return;
        }
        callback(null, ...result);
      },
    );
  };
  const read = (path) =>
    new Promise((resolve, reject) => {
      const url = new URL(path, origin);
      const request = (url.protocol === "https:" ? httpsRequest : httpRequest)(
        url,
        {
          method: "GET",
          agent: false,
          signal: controller.signal,
          lookup,
        },
        (response) => {
          response.on("error", () =>
            reject(new ProbeError(controller.signal.aborted ? "deadline" : "incomplete body")),
          );
          if (response.statusCode !== 200) {
            reject(
              new ProbeError(
                response.statusCode >= 300 && response.statusCode < 400 ? "redirect" : "status",
              ),
            );
            response.destroy();
            return;
          }
          let size = 0;
          const chunks = [];
          response.on("data", (chunk) => {
            size += chunk.length;
            if (size > 1024) {
              reject(new ProbeError("body too large"));
              response.destroy();
              return;
            }
            chunks.push(chunk);
          });
          response.on("end", () => {
            if (!response.complete) reject(new ProbeError("incomplete body"));
            else resolve(Buffer.concat(chunks).toString("utf8"));
          });
          response.on("close", () => {
            if (!response.complete) reject(new ProbeError("incomplete body"));
          });
        },
      );
      request.once("upgrade", (_response, socket) => {
        socket.destroy();
        reject(new ProbeError("status"));
      });
      request.on("error", () =>
        reject(new ProbeError(controller.signal.aborted ? "deadline" : "transport")),
      );
      request.end();
    });
  try {
    const health = await read(HEALTH_PATH);
    deadline();
    if (health !== HEALTH_BODY) throw new ProbeError("invalid health body");
    const revision = await read(REVISION_PATH);
    deadline();
    if (!isRevision(revision)) throw new ProbeError("invalid revision body");
    return revision;
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

export async function diagnostic(identity, args) {
  const usage = `${identity} diagnostic scaffold\nUsage: check --gateway <origin>\nNo agent execution or Telegram polling is implemented.`;
  if (!args.length || (args.length === 1 && args[0] === "--help")) {
    console.log(usage);
    return 0;
  }
  if (args.length !== 3 || args[0] !== "check" || args[1] !== "--gateway") {
    console.error(`Invalid arguments. ${usage}`);
    return 1;
  }
  let origin;
  try {
    origin = parseOrigin(args[2]);
  } catch {
    console.error(
      "Invalid origin: use a bare HTTP(S) origin without credentials, path, query or fragment",
    );
    return 1;
  }
  try {
    const revision = await checkGateway(origin);
    console.log(`${identity}: gateway revision ${revision}`);
    return 0;
  } catch (error) {
    const category = error instanceof ProbeError ? error.message : "transport";
    console.error(`${identity}: gateway check failed (${category})`);
    return 1;
  }
}
