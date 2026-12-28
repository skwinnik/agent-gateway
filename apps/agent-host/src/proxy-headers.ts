import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import { parseEnrollmentOrigin } from "./enrollment-client.ts";

const token = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const environmentName = /^[A-Za-z_][A-Za-z0-9_]*$/;
const reference = /^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$/;
const reserved = new Set([
  "host",
  "signature",
  "signature-input",
  "content-digest",
  "digest",
  "content-length",
  "content-type",
  "transfer-encoding",
  "connection",
  "upgrade",
  "te",
  "trailer",
  "expect",
  "keep-alive",
  "origin",
  "authorization",
  "forwarded",
]);

export type ProxyHeaderConfig = Readonly<{
  origin: string;
  httpHeaders: Readonly<Record<string, string>>;
}>;

function invalid(): never {
  throw new Error("Invalid Agent Host header configuration");
}

// Accept only JSON objects and strings. This is also a YAML-compatible subset.
// Parsing keys here catches duplicates that JSON.parse would silently replace.
function parseStrictObject(text: string): unknown {
  let at = 0;
  function space(): void {
    while (at < text.length && /[ \t\r\n]/.test(text[at])) at++;
  }
  function string(): string {
    const start = at;
    if (text[at++] !== '"') invalid();
    while (at < text.length) {
      const character = text[at++];
      if (character === '"') {
        try {
          const value: unknown = JSON.parse(text.slice(start, at));
          if (typeof value === "string") return value;
        } catch {
          /* Invalid string. */
        }
        invalid();
      }
      if (character === "\\") at++;
    }
    invalid();
  }
  function object(depth: number): Record<string, unknown> {
    if (depth > 3 || text[at++] !== "{") invalid();
    const result: Record<string, unknown> = Object.create(null);
    space();
    if (text[at] === "}") {
      at++;
      return result;
    }
    for (;;) {
      space();
      const key = string();
      if (Object.hasOwn(result, key)) invalid();
      space();
      if (text[at++] !== ":") invalid();
      space();
      result[key] = text[at] === "{" ? object(depth + 1) : string();
      space();
      const next = text[at++];
      if (next === "}") return result;
      if (next !== ",") invalid();
    }
  }
  space();
  const parsed = object(1);
  space();
  if (at !== text.length) invalid();
  return parsed;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseProxyHeaderConfig(
  text: string,
  environment: Readonly<Record<string, string | undefined>>,
): ProxyHeaderConfig {
  if (typeof text !== "string" || Buffer.byteLength(text) > 8192) invalid();
  const root = parseStrictObject(text);
  if (!record(root) || Object.keys(root).join() !== "gateway") invalid();
  const gateway = root.gateway;
  if (!record(gateway) || Object.keys(gateway).sort().join() !== "httpHeaders,origin") invalid();
  if (typeof gateway.origin !== "string" || !record(gateway.httpHeaders)) invalid();
  let origin: string;
  try {
    origin = parseEnrollmentOrigin(gateway.origin);
  } catch {
    invalid();
  }
  const fields = Object.entries(gateway.httpHeaders);
  if (fields.length > 16) invalid();
  const headers: Record<string, string> = Object.create(null);
  const names = new Set<string>();
  for (const [name, raw] of fields) {
    const lower = name.toLowerCase();
    if (
      name.length > 128 ||
      !token.test(name) ||
      names.has(lower) ||
      reserved.has(lower) ||
      lower.startsWith("sec-websocket-") ||
      lower.startsWith("x-forwarded-")
    )
      invalid();
    names.add(lower);
    if (typeof raw !== "string") invalid();
    const match = reference.exec(raw);
    if (!match || !environmentName.test(match[1])) invalid();
    const value: unknown = environment[match[1]];
    if (
      typeof value !== "string" ||
      value.length === 0 ||
      value.length > 1024 ||
      !/^[\x20-\x7e]+$/.test(value)
    )
      invalid();
    headers[name] = value;
  }
  return Object.freeze({ origin, httpHeaders: Object.freeze(headers) });
}

export function loadProxyHeaderConfig(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): ProxyHeaderConfig | undefined {
  const path = environment.AGENT_HOST_CONFIG_FILE;
  if (path === undefined) return undefined;
  if (!path || path.length > 4096) invalid();
  try {
    const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      if (!fstatSync(fd).isFile()) invalid();
      const bytes = Buffer.alloc(8193);
      let size = 0;
      while (size < bytes.length) {
        const count = readSync(fd, bytes, size, bytes.length - size, null);
        if (count === 0) break;
        size += count;
      }
      if (size > 8192) invalid();
      return parseProxyHeaderConfig(
        new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size)),
        environment,
      );
    } finally {
      closeSync(fd);
    }
  } catch {
    invalid();
  }
}

export function proxyHeadersForRequest(
  config: ProxyHeaderConfig | undefined,
  requestUrl: string,
  savedOrigin?: string,
): Readonly<Record<string, string>> {
  if (!config) return Object.freeze({});
  let url: URL;
  try {
    url = new URL(requestUrl);
  } catch {
    invalid();
  }
  if (
    url.username ||
    url.password ||
    url.protocol !== "https:" ||
    url.hostname !== new URL(config.origin).hostname ||
    (url.port || "443") !== "443" ||
    (savedOrigin !== undefined && savedOrigin !== config.origin)
  )
    invalid();
  return Object.freeze({ ...config.httpHeaders });
}
