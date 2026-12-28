import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { performance } from "node:perf_hooks";
import { prepareEnrollment } from "./enrollment-crypto.ts";
import type { IssuerState } from "./enrollment-crypto.ts";
import type { RegistryStore } from "./registry-store.ts";

export const registryRoutes = new Map<string, "list" | "defaults" | "issue" | "revoke" | "disable">(
  [
    ["GET /api/admin/registry", "list"],
    ["PUT /api/admin/registry/defaults", "defaults"],
    ["POST /api/admin/registry/links", "issue"],
    ["POST /api/admin/registry/links/revoke", "revoke"],
    ["POST /api/admin/registry/agents/disable", "disable"],
  ],
);
const idPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
type Current = { isCurrent(): boolean };

function uniqueJsonKeys(source: string): boolean {
  let position = 0;
  const space = () => {
    while (/\s/.test(source[position] ?? "")) position++;
  };
  const string = (): string => {
    const start = position++;
    while (position < source.length) {
      const character = source[position++];
      if (character === "\\") position++;
      else if (character === '"') {
        const parsed: unknown = JSON.parse(source.slice(start, position));
        if (typeof parsed !== "string") throw new Error("Invalid request");
        return parsed;
      }
    }
    throw new Error("Invalid request");
  };
  const value = (): boolean => {
    space();
    if (source[position] === '"') {
      string();
      return true;
    }
    if (source[position] === "{") {
      position++;
      const seen = new Set<string>();
      space();
      while (source[position] !== "}") {
        const key = string();
        if (seen.has(key)) return false;
        seen.add(key);
        space();
        position++;
        if (!value()) return false;
        space();
        if (source[position] !== ",") break;
        position++;
        space();
      }
      position++;
      return true;
    }
    if (source[position] === "[") {
      position++;
      space();
      while (source[position] !== "]") {
        if (!value()) return false;
        space();
        if (source[position] !== ",") break;
        position++;
      }
      position++;
      return true;
    }
    while (position < source.length && !/[\s,}\]]/.test(source[position] ?? "")) position++;
    return true;
  };
  return value();
}

export function rawField(request: IncomingMessage, name: string): string | undefined {
  let value: string | undefined;
  let count = 0;
  for (let i = 0; i < request.rawHeaders.length; i += 2) {
    if (request.rawHeaders[i]?.toLowerCase() === name) {
      count++;
      value = request.rawHeaders[i + 1];
    }
  }
  return count === 1 && value !== undefined && !value.includes(",") ? value : undefined;
}
export function exact(value: unknown, names: string[]): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length === names.length &&
    names.every((name) => Object.hasOwn(value, name))
  );
}
export function reply(
  response: ServerResponse,
  status: number,
  value?: unknown,
  cap = 131072,
): void {
  if (response.destroyed || response.writableEnded) return;
  response.setHeader("Cache-Control", "no-store");
  response.statusCode = status;
  if (value === undefined) {
    response.end();
    return;
  }
  const body = JSON.stringify(value);
  if (Buffer.byteLength(body) > cap) {
    response.statusCode = 503;
    response.end();
    return;
  }
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.end(body);
}
function rejectAndClose(_request: IncomingMessage, response: ServerResponse, status: number): void {
  response.shouldKeepAlive = false;
  reply(response, status);
}
export function readBody(
  request: IncomingMessage,
  response: ServerResponse,
  cap: number,
  signal: AbortSignal,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const declaredLength = rawField(request, "content-length");
    if (declaredLength !== undefined && Number(declaredLength) > cap) {
      request.pause();
      response.shouldKeepAlive = false;
      reject(new Error("Invalid request"));
      return;
    }
    const parts: Buffer[] = [];
    let size = 0;
    let settled = false;
    const cleanup = () => {
      request.off("data", data);
      request.off("end", end);
      request.off("error", error);
      request.off("aborted", aborted);
      signal.removeEventListener("abort", aborted);
    };
    const fail = () => {
      if (!settled) {
        settled = true;
        cleanup();
        reject(new Error("Invalid request"));
      }
    };
    const data = (part: Buffer) => {
      size += part.length;
      if (size > cap) {
        fail();
        request.pause();
        response.shouldKeepAlive = false;
        return;
      }
      parts.push(part);
    };
    const end = () => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        const source = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(parts));
        const parsed: unknown = JSON.parse(source);
        if (!uniqueJsonKeys(source)) throw new Error("Invalid request");
        resolve(parsed);
      } catch {
        reject(new Error("Invalid request"));
      }
    };
    const error = () => fail();
    const aborted = () => fail();
    if (signal.aborted) {
      fail();
      return;
    }
    request.on("data", data);
    request.once("end", end);
    request.once("error", error);
    request.once("aborted", aborted);
    signal.addEventListener("abort", aborted, { once: true });
  });
}
export function jsonContent(request: IncomingMessage): boolean {
  return rawField(request, "content-type")?.toLowerCase() === "application/json";
}
function available(
  signal: AbortSignal,
  response: ServerResponse,
  deadline: number,
  stopping: () => boolean,
  current?: Current,
): boolean {
  return (
    !signal.aborted &&
    !stopping() &&
    performance.now() < deadline &&
    !response.destroyed &&
    !response.writableEnded &&
    (current === undefined || current.isCurrent())
  );
}
function unavailable(
  signal: AbortSignal,
  response: ServerResponse,
  deadline: number,
  stopping: () => boolean,
  current?: Current,
  closeOnDenial?: IncomingMessage,
): boolean {
  if (available(signal, response, deadline, stopping, current)) return false;
  if (response.destroyed || response.writableEnded) return true;
  if (signal.aborted || stopping() || performance.now() >= deadline) response.destroy();
  else if (closeOnDenial) rejectAndClose(closeOnDenial, response, 403);
  else reply(response, 403);
  return true;
}
export function declaredBody(request: IncomingMessage): boolean {
  return request.rawHeaders.some((field, index) => {
    if (index % 2 !== 0) return false;
    const name = field.toLowerCase();
    return (
      name === "transfer-encoding" ||
      (name === "content-length" && request.rawHeaders[index + 1] !== "0")
    );
  });
}

export async function handleRegistryAdmin(input: {
  request: IncomingMessage;
  response: ServerResponse;
  signal: AbortSignal;
  current: Current;
  adminHost: string;
  agentOrigin: string;
  store: RegistryStore;
  deadline: number;
  stopping: () => boolean;
  onAgentDisabled?: (agentId: string) => void;
}): Promise<void> {
  const { request, response, signal, current, adminHost, agentOrigin, store, deadline, stopping } =
    input;
  const action = registryRoutes.get(`${request.method} ${request.url}`);
  if (!action) {
    reply(response, 404);
    return;
  }
  if (unavailable(signal, response, deadline, stopping, current, request)) return;
  if (action === "list" && declaredBody(request)) {
    rejectAndClose(request, response, 400);
    return;
  }
  if (
    action !== "list" &&
    (rawField(request, "origin") !== `https://${adminHost}` || !jsonContent(request))
  ) {
    rejectAndClose(request, response, 403);
    return;
  }
  let body: unknown;
  if (action !== "list") {
    try {
      body = await readBody(request, response, 4096, signal);
    } catch {
      if (!unavailable(signal, response, deadline, stopping, current)) reply(response, 400);
      return;
    }
  }
  if (unavailable(signal, response, deadline, stopping, current)) return;
  if (
    action === "defaults" &&
    (!exact(body, ["ttlMinutes"]) ||
      !Number.isInteger(body.ttlMinutes) ||
      typeof body.ttlMinutes !== "number" ||
      body.ttlMinutes < 1 ||
      body.ttlMinutes > 60)
  ) {
    reply(response, 400);
    return;
  }
  if (action === "issue" && !exact(body, [])) {
    reply(response, 400);
    return;
  }
  if (
    action === "revoke" &&
    (!exact(body, ["id"]) || typeof body.id !== "string" || !idPattern.test(body.id))
  ) {
    reply(response, 400);
    return;
  }
  if (
    action === "disable" &&
    (!exact(body, ["id", "disabled"]) ||
      typeof body.id !== "string" ||
      !idPattern.test(body.id) ||
      typeof body.disabled !== "boolean")
  ) {
    reply(response, 400);
    return;
  }
  if (unavailable(signal, response, deadline, stopping, current)) return;
  try {
    if (action === "list") {
      const snapshot = store.transaction((tx) => {
        if (!available(signal, response, deadline, stopping, current))
          throw new Error("Unavailable");
        return tx.registrySnapshot(Date.now());
      });
      if (!unavailable(signal, response, deadline, stopping, current))
        reply(response, 200, snapshot);
    } else if (
      action === "defaults" &&
      exact(body, ["ttlMinutes"]) &&
      typeof body.ttlMinutes === "number"
    ) {
      const ttlMinutes = body.ttlMinutes;
      store.transaction((tx) => {
        if (!available(signal, response, deadline, stopping, current))
          throw new Error("Unavailable");
        tx.setDefaultTtl(ttlMinutes);
      });
      if (!unavailable(signal, response, deadline, stopping, current))
        reply(response, 200, { defaultTtlMinutes: ttlMinutes });
    } else if (action === "issue") {
      const tokenBytes = randomBytes(32);
      const tokenDigest = createHash("sha256").update(tokenBytes).digest("hex");
      const id = randomUUID();
      const issued = store.transaction((tx) => {
        if (!available(signal, response, deadline, stopping, current))
          throw new Error("Unavailable");
        return tx.issueLink({ id, tokenDigest, now: Date.now() });
      });
      if (unavailable(signal, response, deadline, stopping, current)) return;
      if (!issued) {
        reply(response, 409);
        return;
      }
      reply(response, 200, {
        id: issued.id,
        expiresAt: issued.expiresAt,
        url: `${agentOrigin}/connect#${tokenBytes.toString("base64url")}`,
      });
    } else if (action === "revoke" && exact(body, ["id"]) && typeof body.id === "string") {
      const id = body.id;
      const revoked = store.transaction((tx) => {
        if (!available(signal, response, deadline, stopping, current))
          throw new Error("Unavailable");
        return tx.revokeLink(id, Date.now());
      });
      if (!unavailable(signal, response, deadline, stopping, current))
        reply(response, revoked ? 200 : 404, revoked ? { revoked: true } : undefined);
    } else if (
      action === "disable" &&
      exact(body, ["id", "disabled"]) &&
      typeof body.id === "string" &&
      typeof body.disabled === "boolean"
    ) {
      const id = body.id;
      const disabled = body.disabled;
      const changed = store.transaction((tx) => {
        if (!available(signal, response, deadline, stopping, current))
          throw new Error("Unavailable");
        return tx.setAgentDisabled(id, disabled);
      });
      // Revocation follows durable commit, independently of response delivery.
      if (changed && disabled) input.onAgentDisabled?.(id);
      if (!unavailable(signal, response, deadline, stopping, current))
        reply(
          response,
          changed ? 200 : 404,
          changed ? { id: body.id, disabled: body.disabled } : undefined,
        );
    }
  } catch {
    if (!unavailable(signal, response, deadline, stopping, current)) reply(response, 503);
  }
}

export function createRegistrationHandler(input: { store: RegistryStore; issuer: IssuerState }) {
  let active = 0;
  return async (
    request: IncomingMessage,
    response: ServerResponse,
    signal: AbortSignal,
    deadline: number,
    stopping: () => boolean,
  ): Promise<void> => {
    if (!jsonContent(request)) {
      rejectAndClose(request, response, 400);
      return;
    }
    if (active >= 8) {
      rejectAndClose(request, response, 503);
      return;
    }
    active++;
    try {
      let body: unknown;
      try {
        body = await readBody(request, response, 8192, signal);
      } catch {
        if (!unavailable(signal, response, deadline, stopping)) reply(response, 400);
        return;
      }
      if (unavailable(signal, response, deadline, stopping)) return;
      if (
        !exact(body, ["token", "csrPem"]) ||
        typeof body.token !== "string" ||
        typeof body.csrPem !== "string" ||
        body.csrPem.length > 8192
      ) {
        reply(response, 400);
        return;
      }
      const token = body.token;
      const csrPem = body.csrPem;
      if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
        reply(response, 400);
        return;
      }
      const bytes = Buffer.from(token, "base64url");
      if (bytes.length !== 32 || bytes.toString("base64url") !== token) {
        reply(response, 400);
        return;
      }
      const tokenDigest = createHash("sha256").update(bytes).digest("hex");
      if (unavailable(signal, response, deadline, stopping)) return;
      try {
        if (
          !input.store.transaction((tx) => {
            if (!available(signal, response, deadline, stopping)) throw new Error("Unavailable");
            return tx.canEnroll(tokenDigest, Date.now());
          })
        ) {
          reply(response, 409);
          return;
        }
      } catch {
        if (!unavailable(signal, response, deadline, stopping)) reply(response, 503);
        return;
      }
      if (unavailable(signal, response, deadline, stopping)) return;
      let prepared;
      try {
        prepared = await prepareEnrollment({
          issuer: input.issuer,
          csrPem,
          token,
          now: Date.now(),
        });
      } catch {
        if (!unavailable(signal, response, deadline, stopping)) reply(response, 400);
        return;
      }
      if (unavailable(signal, response, deadline, stopping)) return;
      try {
        const result = input.store.transaction((tx) => {
          if (!available(signal, response, deadline, stopping)) throw new Error("Unavailable");
          return tx.consumeLink(prepared, Date.now());
        });
        if (unavailable(signal, response, deadline, stopping)) return;
        if (result !== "registered") {
          reply(response, 409);
          return;
        }
        reply(
          response,
          201,
          {
            agentId: prepared.agentId,
            certificatePem: prepared.certificatePem,
            issuerCertificatePem: prepared.issuerCertificatePem,
          },
          16384,
        );
      } catch {
        if (!unavailable(signal, response, deadline, stopping)) reply(response, 503);
      }
    } finally {
      active--;
    }
  };
}
