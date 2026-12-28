import { createConnection, createServer } from "node:net";
import { generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { rmSync } from "node:fs";
import { resolve } from "node:path";
import { gatewayFixture, launch, ready, stop } from "../source-fixture.mjs";

export const resources = [
  "/",
  "/assets/admin.css",
  "/assets/admin.js",
  "/assets/gate.svg",
  "/api/admin/status",
];
export const settings = () => ({
  GATEWAY_ADMIN_HOST: "console.example.test",
  GATEWAY_ACCESS_ISSUER: "https://fictional-team.cloudflareaccess.com",
  GATEWAY_ACCESS_AUD: randomBytes(32).toString("hex"),
  GATEWAY_ADMIN_EMAIL: "operator@example.test",
});
export function signer(config) {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const kid = randomBytes(12).toString("hex");
  return {
    publicKey,
    jwk: { ...publicKey.export({ format: "jwk" }), kid, alg: "RS256", use: "sig" },
    assertion(claims = {}, header = {}) {
      const now = Math.floor(Date.now() / 1000);
      const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
      const input = [
        encode({ alg: "RS256", kid, ...header }),
        encode({
          iss: config.GATEWAY_ACCESS_ISSUER,
          aud: config.GATEWAY_ACCESS_AUD,
          email: config.GATEWAY_ADMIN_EMAIL,
          sub: "fictional-person",
          type: "app",
          iat: now - 1,
          nbf: now - 1,
          exp: now + 3600,
          ...claims,
        }),
      ].join(".");
      return `${input}.${sign("RSA-SHA256", Buffer.from(input), privateKey).toString("base64url")}`;
    },
  };
}
export function rawRequest(
  target,
  { method = "GET", headers = [], version = "1.1", signal, pipeline = 1 } = {},
) {
  return new Promise((resolveRequest, reject) => {
    const socket = createConnection({ host: "127.0.0.1", port: 8080 });
    const abort = () => socket.destroy();
    signal?.addEventListener("abort", abort, { once: true });
    const chunks = [];
    const timer = setTimeout(() => socket.destroy(new Error("Local HTTP deadline")), 4500);
    socket.on("connect", () =>
      socket.write(
        Array.from(
          { length: pipeline },
          (_, index) =>
            `${method} ${target} HTTP/${version}\r\n${headers.map(([name, value]) => `${name}: ${value}\r\n`).join("")}Connection: ${index + 1 === pipeline ? "close" : "keep-alive"}\r\n\r\n`,
        ).join(""),
      ),
    );
    socket.on("data", (chunk) => chunks.push(chunk));
    socket.on("error", () => {
      clearTimeout(timer);
      reject(new Error("Local HTTP transport failed"));
    });
    socket.on("close", () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      const text = Buffer.concat(chunks).toString();
      const split = text.indexOf("\r\n\r\n");
      const head = text.slice(0, split).split("\r\n");
      const responseHeaders = Object.fromEntries(
        head.slice(1).map((line) => {
          const colon = line.indexOf(":");
          return [line.slice(0, colon).toLowerCase(), line.slice(colon + 1).trim()];
        }),
      );
      let body = split < 0 ? "" : text.slice(split + 4);
      if (responseHeaders["transfer-encoding"] === "chunked") {
        let remaining = Buffer.from(body);
        const decoded = [];
        while (remaining.length) {
          const end = remaining.indexOf("\r\n");
          const size = Number.parseInt(remaining.subarray(0, end).toString().split(";")[0], 16);
          if (
            end < 0 ||
            !Number.isFinite(size) ||
            size < 0 ||
            remaining.length < end + 2 + size + 2
          ) {
            reject(new Error("Invalid local HTTP framing"));
            return;
          }
          if (size === 0) break;
          decoded.push(remaining.subarray(end + 2, end + 2 + size));
          remaining = remaining.subarray(end + 2 + size + 2);
        }
        body = Buffer.concat(decoded).toString();
      }
      resolveRequest({
        status: Number(head[0]?.split(" ")[1]),
        headers: responseHeaders,
        body,
        bytes: Buffer.concat(chunks).length,
      });
    });
  });
}
export async function exclusivePort() {
  const server = createServer();
  await new Promise((resolveListen, reject) => {
    server.once("error", () => reject(new Error("Gateway port is occupied")));
    server.listen(8080, "0.0.0.0", resolveListen);
  });
  await new Promise((resolveClose) => server.close(resolveClose));
}
export async function withGateway(
  config,
  run,
  { args = [], startup = true, prepare, entry, revision } = {},
) {
  await exclusivePort();
  const source = gatewayFixture(entry, revision);
  await prepare?.(source);
  const child = launch(source.entry, typeof args === "function" ? args(source) : args, {
    ...config,
    ...(entry ? { OBSERVE_PACKAGED_STORAGE: "1" } : {}),
    NODE_OPTIONS: `--require=${resolve("tests/fixtures/administrative-egress.cjs")} --require=${resolve("tests/fixtures/administrative-startup.cjs")}`,
  });
  let egress = 0;
  const events = { storage: 0, listen: 0 };
  child.child.on("message", (message) => {
    if (message.administrative === "egress") egress++;
    if (Object.hasOwn(events, message.administrative)) events[message.administrative]++;
  });
  try {
    if (startup) await ready(child);
    return await run({ ...source, ...child, events, egress: () => egress });
  } finally {
    await stop(child);
    rmSync(source.dir, { recursive: true, force: true });
  }
}
export async function startupOutcome(child) {
  let cancelled = false;
  const listener = (async () => {
    while (!cancelled) {
      try {
        const response = await rawRequest("/healthz", { headers: [["Host", "localhost"]] });
        if (response.status === 200) return "listening";
      } catch {}
      if (!cancelled) await new Promise((resolveWait) => setTimeout(resolveWait, 10));
    }
  })();
  try {
    return await Promise.race([child.done.then(() => "exited"), listener]);
  } finally {
    cancelled = true;
    await listener;
  }
}
