export interface RegistryLink {
  readonly id: string;
  readonly createdAt: number;
  readonly expiresAt: number;
}
export interface RegistryAgent {
  readonly id: string;
  readonly createdAt: number;
  readonly disabled: boolean;
  readonly online: false;
}
export interface RegistrySnapshot {
  readonly defaultTtlMinutes: number;
  readonly links: readonly RegistryLink[];
  readonly agents: readonly RegistryAgent[];
}
export interface IssuedLink {
  readonly id: string;
  readonly expiresAt: number;
  readonly url: string;
}
export interface RegistryWork {
  readonly controller: AbortController;
  readonly deadline: number;
  reader: ReadableStreamDefaultReader<Uint8Array> | null;
}

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const integer = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const timestamp = (value: unknown): value is number => integer(value) && value <= 8640000000000000;
function record(value: unknown, fields: readonly string[]): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).sort().join(",") === [...fields].sort().join(",")
  );
}
function identity(value: unknown): value is string {
  return typeof value === "string" && uuid.test(value);
}
function link(value: unknown): value is RegistryLink {
  return (
    record(value, ["id", "createdAt", "expiresAt"]) &&
    identity(value.id) &&
    timestamp(value.createdAt) &&
    timestamp(value.expiresAt) &&
    value.expiresAt > value.createdAt
  );
}
function agent(value: unknown): value is RegistryAgent {
  return (
    record(value, ["id", "createdAt", "disabled", "online"]) &&
    identity(value.id) &&
    timestamp(value.createdAt) &&
    typeof value.disabled === "boolean" &&
    value.online === false
  );
}
function links(value: unknown): value is RegistryLink[] {
  return Array.isArray(value) && value.length <= 100 && value.every(link);
}
function agents(value: unknown): value is RegistryAgent[] {
  return Array.isArray(value) && value.length <= 1000 && value.every(agent);
}
function snapshot(value: unknown): RegistrySnapshot {
  if (
    !record(value, ["defaultTtlMinutes", "links", "agents"]) ||
    !integer(value.defaultTtlMinutes) ||
    value.defaultTtlMinutes < 1 ||
    value.defaultTtlMinutes > 60 ||
    !links(value.links) ||
    !agents(value.agents) ||
    new Set(value.links.map((item) => item.id)).size !== value.links.length ||
    new Set(value.agents.map((item) => item.id)).size !== value.agents.length
  )
    throw new Error("Invalid registry");
  return { defaultTtlMinutes: value.defaultTtlMinutes, links: value.links, agents: value.agents };
}
function issued(value: unknown): IssuedLink {
  if (
    !record(value, ["id", "expiresAt", "url"]) ||
    !identity(value.id) ||
    !timestamp(value.expiresAt) ||
    typeof value.url !== "string"
  )
    throw new Error("Invalid issue result");
  let url: URL;
  try {
    url = new URL(value.url);
  } catch {
    throw new Error("Invalid issue result");
  }
  if (
    url.protocol !== "https:" ||
    !url.hostname ||
    url.hostname.length > 253 ||
    !url.hostname
      .split(".")
      .every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ||
    url.username ||
    url.password ||
    url.pathname !== "/connect" ||
    value.url.includes("?") ||
    url.port ||
    url.hostname === globalThis.location.hostname ||
    /^\d+\.\d+\.\d+\.\d+$/.test(url.hostname) ||
    url.hostname.includes(":") ||
    !/^#[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(url.hash) ||
    url.href !== value.url
  )
    throw new Error("Invalid issue result");
  return { id: value.id, expiresAt: value.expiresAt, url: value.url };
}
function bounded<T>(
  work: RegistryWork,
  operation: Promise<T>,
  late?: (value: T) => void,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const cleanup = (): boolean => {
      if (settled) return false;
      settled = true;
      clearTimeout(timer);
      work.controller.signal.removeEventListener("abort", onAbort);
      return true;
    };
    const onAbort = (): void => {
      if (cleanup()) reject(new Error("Expired"));
    };
    const timer = setTimeout(
      () => {
        onAbort();
        work.controller.abort();
      },
      Math.max(0, work.deadline - performance.now()),
    );
    work.controller.signal.addEventListener("abort", onAbort, { once: true });
    if (work.controller.signal.aborted || performance.now() >= work.deadline) onAbort();
    void operation.then(
      (value) => {
        if (settled) late?.(value);
        else if (cleanup()) resolve(value);
      },
      () => {
        if (cleanup()) reject(new Error("Request failed"));
      },
    );
  });
}
async function exchange(
  work: RegistryWork,
  path: string,
  method: "GET" | "PUT" | "POST",
  body: string | null,
  expected: number,
  request: typeof fetch,
): Promise<unknown> {
  const response = await bounded(
    work,
    request(path, {
      method,
      mode: "same-origin",
      cache: "no-store",
      redirect: "error",
      signal: work.controller.signal,
      ...(body === null ? {} : { headers: { "Content-Type": "application/json" }, body }),
    }),
    (late) => {
      if (late.body) void late.body.cancel().catch(() => undefined);
    },
  );
  if (
    response.status !== expected ||
    response.redirected ||
    response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !==
      "application/json" ||
    !response.body
  ) {
    if (response.body) void response.body.cancel().catch(() => undefined);
    throw new Error("Invalid response");
  }
  // Chromium can spuriously abort a stream after EOF unless its unused tee branch is cancelled.
  const cloneBody = response.clone().body;
  if (cloneBody) void cloneBody.cancel().catch(() => undefined);
  const reader = response.body.getReader();
  work.reader = reader;
  const bytes = new Uint8Array(128 * 1024);
  let length = 0;
  let complete = false;
  try {
    while (true) {
      const part = await bounded(work, reader.read());
      if (part.done) break;
      if (length + part.value.byteLength > bytes.length)
        throw new Error("Oversized registry response");
      bytes.set(part.value, length);
      length += part.value.byteLength;
    }
    complete = true;
  } finally {
    if (!complete) void reader.cancel().catch(() => undefined);
    reader.releaseLock();
    if (work.reader === reader) work.reader = null;
  }
  const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, length));
  const result: unknown = JSON.parse(decoded);
  if (performance.now() >= work.deadline) throw new Error("Expired");
  return result;
}
export async function readRegistry(
  work: RegistryWork,
  request: typeof fetch = fetch,
): Promise<RegistrySnapshot> {
  return snapshot(await exchange(work, "/api/admin/registry", "GET", null, 200, request));
}
export async function issueRegistryLink(
  work: RegistryWork,
  request: typeof fetch = fetch,
): Promise<IssuedLink> {
  return issued(await exchange(work, "/api/admin/registry/links", "POST", "{}", 200, request));
}
export async function setRegistryTtl(
  work: RegistryWork,
  ttlMinutes: number,
  request: typeof fetch = fetch,
): Promise<void> {
  if (!integer(ttlMinutes) || ttlMinutes < 1 || ttlMinutes > 60)
    throw new Error("Invalid lifetime");
  const value = await exchange(
    work,
    "/api/admin/registry/defaults",
    "PUT",
    JSON.stringify({ ttlMinutes }),
    200,
    request,
  );
  if (!record(value, ["defaultTtlMinutes"]) || value.defaultTtlMinutes !== ttlMinutes)
    throw new Error("Invalid result");
}
export async function revokeRegistryLink(
  work: RegistryWork,
  id: string,
  request: typeof fetch = fetch,
): Promise<void> {
  if (!identity(id)) throw new Error("Invalid identity");
  const value = await exchange(
    work,
    "/api/admin/registry/links/revoke",
    "POST",
    JSON.stringify({ id }),
    200,
    request,
  );
  if (!record(value, ["revoked"]) || value.revoked !== true) throw new Error("Invalid result");
}
export async function setAgentDisabled(
  work: RegistryWork,
  id: string,
  disabled: boolean,
  request: typeof fetch = fetch,
): Promise<void> {
  if (!identity(id)) throw new Error("Invalid identity");
  const value = await exchange(
    work,
    "/api/admin/registry/agents/disable",
    "POST",
    JSON.stringify({ id, disabled }),
    200,
    request,
  );
  if (!record(value, ["id", "disabled"]) || value.id !== id || value.disabled !== disabled)
    throw new Error("Invalid result");
}
