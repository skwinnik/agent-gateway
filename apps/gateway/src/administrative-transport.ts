import { createIsolatedLookup } from "@agent-gateway/gateway-probes/isolated-lookup";
import { request } from "node:https";
import { importJWK } from "jose";
import type { IncomingMessage } from "node:http";
import type { LookupFunction } from "node:net";

const failure = () => new Error("Administrative key retrieval unavailable");
const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
export type AdministrativeKey = Readonly<{ key: CryptoKey | Uint8Array; n: string; e: string }>;
export function isAdministrativeIssuer(issuer: unknown): issuer is string {
  return (
    typeof issuer === "string" &&
    /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/.test(issuer) &&
    !issuer.endsWith("\n")
  );
}

// System DNS runs outside the gateway's libuv pool. A blocked native lookup can
// then be killed, rather than surviving cancellation and preventing shutdown.
// JSON.parse alone silently accepts duplicate members. Scan the bounded JSON
// grammar first so neither duplicate key fields nor duplicate root keys can
// select an ambiguous interpretation. JSON.parse still performs all decoding.
function unambiguousJSON(text: string): unknown {
  let position = 0;
  const space = () => {
    while (/[\t\n\r ]/.test(text[position] || "x")) position++;
  };
  const string = (): string => {
    const start = position++;
    while (position < text.length) {
      const char = text[position++];
      if (char === "\\") position++;
      else if (char === '"') return JSON.parse(text.slice(start, position));
    }
    throw failure();
  };
  const value = (depth: number): void => {
    if (depth > 32) throw failure();
    space();
    const char = text[position];
    if (char === '"') {
      string();
      return;
    }
    if (char === "{" || char === "[") {
      const end = char === "{" ? "}" : "]";
      const names = new Set();
      position++;
      space();
      if (text[position] === end) {
        position++;
        return;
      }
      for (;;) {
        space();
        if (char === "{") {
          if (text[position] !== '"') throw failure();
          const name = string();
          if (names.has(name)) throw failure();
          names.add(name);
          space();
          if (text[position++] !== ":") throw failure();
        }
        value(depth + 1);
        space();
        const next = text[position++];
        if (next === end) return;
        if (next !== ",") throw failure();
      }
    }
    const start = position;
    while (position < text.length && !/[\s,}\]]/.test(text[position])) position++;
    if (position === start) throw failure();
    JSON.parse(text.slice(start, position));
  };
  value(0);
  space();
  if (position !== text.length) throw failure();
  return JSON.parse(text);
}

function integer(encoded: unknown): Buffer {
  if (typeof encoded !== "string" || !/^[A-Za-z0-9_-]+$/.test(encoded)) throw failure();
  const bytes = Buffer.from(encoded, "base64url");
  if (!bytes.length || bytes[0] === 0 || bytes.toString("base64url") !== encoded) throw failure();
  return bytes;
}

async function validate(body: Buffer, check: () => void): Promise<Map<string, AdministrativeKey>> {
  const data = unambiguousJSON(new TextDecoder("utf-8", { fatal: true }).decode(body));
  check();
  if (!object(data) || !Array.isArray(data.keys) || data.keys.length < 1 || data.keys.length > 16)
    throw failure();
  const keys = new Map<string, AdministrativeKey>();
  for (const jwk of data.keys) {
    if (
      !object(jwk) ||
      jwk.kty !== "RSA" ||
      typeof jwk.kid !== "string" ||
      !jwk.kid.trim() ||
      jwk.kid.length > 128 ||
      keys.has(jwk.kid) ||
      ["d", "p", "q", "dp", "dq", "qi", "oth", "k", "priv"].some((field) =>
        Object.hasOwn(jwk, field),
      ) ||
      (Object.hasOwn(jwk, "alg") && jwk.alg !== "RS256") ||
      (Object.hasOwn(jwk, "use") && jwk.use !== "sig") ||
      (Object.hasOwn(jwk, "key_ops") &&
        (!Array.isArray(jwk.key_ops) || jwk.key_ops.length !== 1 || jwk.key_ops[0] !== "verify"))
    )
      throw failure();
    const modulus = integer(jwk.n);
    const exponent = integer(jwk.e);
    const bits = (modulus.length - 1) * 8 + 32 - Math.clz32(modulus[0]);
    if (
      bits < 2048 ||
      exponent.length > modulus.length ||
      (exponent.length === modulus.length && Buffer.compare(exponent, modulus) >= 0) ||
      !((modulus.at(-1) ?? 0) & 1) ||
      !((exponent.at(-1) ?? 0) & 1) ||
      (exponent.length === 1 && exponent[0] < 3)
    )
      throw failure();
    // Import every complete public JWK, including unused members and metadata.
    // Certificate fields are ignored by jose and never select network URLs.
    const key = await importJWK(jwk, "RS256");
    check();
    if (typeof jwk.n !== "string" || typeof jwk.e !== "string") throw failure();
    keys.set(jwk.kid, Object.freeze({ key, n: jwk.n, e: jwk.e }));
  }
  check();
  return keys;
}

export async function fetchAdministrativeKeys(
  issuer: string,
  signal?: AbortSignal,
): Promise<Map<string, AdministrativeKey>> {
  if (!isAdministrativeIssuer(issuer)) throw failure();
  const started = performance.now();
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) abort();
  const timer = setTimeout(abort, 3000);
  const check = () => {
    if (controller.signal.aborted || performance.now() - started >= 3000) throw failure();
  };
  let rejectCancellation = () => {};
  const cancelled = new Promise<never>((_resolve, reject) => {
    rejectCancellation = () => reject(failure());
  });
  void cancelled.catch(() => {});
  controller.signal.addEventListener("abort", rejectCancellation, { once: true });
  const hostname = new URL(issuer).hostname;
  const isolated = createIsolatedLookup(controller.signal);
  const lookup: LookupFunction = (host, options, callback) => {
    try {
      check();
      if (host !== hostname) throw failure();
    } catch {
      callback(failure(), "", 4);
      return;
    }
    isolated.lookup(host, options, callback);
  };
  try {
    check();
    const body = await new Promise<Buffer>((resolveBody, reject) => {
      let response: IncomingMessage | undefined;
      const fail = () => {
        response?.destroy();
        outgoing.destroy();
        abort();
        reject(failure());
      };
      const outgoing = request(
        `${issuer}/cdn-cgi/access/certs`,
        {
          method: "GET",
          agent: false,
          rejectUnauthorized: true,
          signal: controller.signal,
          lookup,
        },
        (incoming) => {
          response = incoming;
          if (incoming.statusCode !== 200) {
            fail();
            return;
          }
          let length = 0;
          const chunks: Buffer[] = [];
          incoming.on("error", fail);
          incoming.on("data", (chunk) => {
            try {
              check();
            } catch {
              fail();
              return;
            }
            length += chunk.length;
            if (length > 64 * 1024) {
              fail();
              return;
            }
            chunks.push(chunk);
          });
          incoming.once("end", () => {
            try {
              check();
              if (!incoming.complete) throw failure();
            } catch {
              fail();
              return;
            }
            resolveBody(Buffer.concat(chunks));
          });
          incoming.once("close", () => {
            if (!incoming.complete) fail();
          });
        },
      );
      outgoing.once("upgrade", (_incoming, socket) => {
        socket.destroy();
        fail();
      });
      outgoing.on("error", fail);
      outgoing.end();
    });
    check();
    return await Promise.race([validate(body, check), cancelled]);
  } catch {
    throw failure();
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
    controller.signal.removeEventListener("abort", rejectCancellation);
    abort();
    await isolated.drained();
  }
}
