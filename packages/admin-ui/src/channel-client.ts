export interface Channel {
  readonly id: string;
  readonly enabled: boolean;
  readonly hasCredential: boolean;
}
export interface Chat {
  readonly id: string;
  readonly agentIds: readonly string[];
}
export interface ChatPage {
  readonly items: readonly Chat[];
  readonly nextAfter: string | null;
}
export interface ChatResult {
  readonly channelId: string;
  readonly chatId: string;
  readonly agentIds: readonly string[];
}
export interface ChannelCredential {
  readonly id: string;
  readonly bearer: string;
}
export interface ChannelWork {
  readonly controller: AbortController;
  readonly deadline: number;
  reader: ReadableStreamDefaultReader<Uint8Array> | null;
}
const channelIdPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const chatIdPattern = /^[A-Za-z0-9._:-]+$/;
const agentIdPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const bearerPattern = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
export const validChannelId = (id: string): boolean => id.length <= 64 && channelIdPattern.test(id);
export const validChatId = (id: string): boolean => id.length <= 128 && chatIdPattern.test(id);
export const validAgentId = (id: string): boolean => agentIdPattern.test(id);
function record(value: unknown, fields: readonly string[]): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).sort().join(",") === [...fields].sort().join(",")
  );
}
function channel(value: unknown): value is Channel {
  return (
    record(value, ["id", "enabled", "hasCredential"]) &&
    typeof value.id === "string" &&
    validChannelId(value.id) &&
    typeof value.enabled === "boolean" &&
    typeof value.hasCredential === "boolean"
  );
}
function ids(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= 64 &&
    value.every((id) => typeof id === "string" && validAgentId(id)) &&
    value.every((id, index) => index === 0 || value[index - 1] < id)
  );
}
function chat(value: unknown): value is Chat {
  return (
    record(value, ["id", "agentIds"]) &&
    typeof value.id === "string" &&
    validChatId(value.id) &&
    ids(value.agentIds)
  );
}
function chatResult(value: unknown): value is ChatResult {
  return (
    record(value, ["channelId", "chatId", "agentIds"]) &&
    typeof value.channelId === "string" &&
    validChannelId(value.channelId) &&
    typeof value.chatId === "string" &&
    validChatId(value.chatId) &&
    ids(value.agentIds)
  );
}
async function bounded<T>(
  work: ChannelWork,
  operation: Promise<T>,
  late?: (value: T) => void,
): Promise<T> {
  return await new Promise<T>((resolve, reject) => {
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
  work: ChannelWork,
  path: string,
  body: object | null,
  request: typeof fetch,
): Promise<unknown> {
  const response = await bounded(
    work,
    request(path, {
      method: body === null ? "GET" : "POST",
      mode: "same-origin",
      cache: "no-store",
      redirect: "error",
      signal: work.controller.signal,
      ...(body === null
        ? {}
        : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    }),
    (late) => {
      if (late.body) void late.body.cancel().catch(() => undefined);
    },
  );
  if (
    response.status !== 200 ||
    response.redirected ||
    response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !==
      "application/json" ||
    !response.body
  ) {
    if (response.body) void response.body.cancel().catch(() => undefined);
    throw new Error("Invalid response");
  }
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
      if (length + part.value.byteLength > bytes.length) throw new Error("Oversized response");
      bytes.set(part.value, length);
      length += part.value.byteLength;
    }
    complete = true;
  } finally {
    if (!complete) void reader.cancel().catch(() => undefined);
    reader.releaseLock();
    if (work.reader === reader) work.reader = null;
  }
  if (performance.now() >= work.deadline) throw new Error("Expired");
  const result: unknown = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, length)),
  );
  return result;
}
export async function listChannels(
  work: ChannelWork,
  request: typeof fetch = fetch,
): Promise<readonly Channel[]> {
  const value = await exchange(work, "/api/admin/channels", null, request);
  if (
    !record(value, ["channels"]) ||
    !Array.isArray(value.channels) ||
    value.channels.length > 32 ||
    !value.channels.every(channel) ||
    !value.channels.every((item, index, list) => index === 0 || list[index - 1].id < item.id)
  )
    throw new Error("Invalid channels");
  return value.channels;
}
export async function createChannel(
  work: ChannelWork,
  id: string,
  enabled: boolean,
  request: typeof fetch = fetch,
): Promise<Channel> {
  if (!validChannelId(id)) throw new Error("Invalid channel ID");
  const value = await exchange(work, "/api/admin/channels/create", { id, enabled }, request);
  if (!channel(value) || value.id !== id || value.enabled !== enabled || value.hasCredential)
    throw new Error("Invalid channel result");
  return value;
}
export async function setChannelState(
  work: ChannelWork,
  id: string,
  enabled: boolean,
  request: typeof fetch = fetch,
): Promise<Channel> {
  if (!validChannelId(id)) throw new Error("Invalid channel ID");
  const value = await exchange(work, "/api/admin/channels/state", { id, enabled }, request);
  if (!channel(value) || value.id !== id || value.enabled !== enabled)
    throw new Error("Invalid channel result");
  return value;
}
export async function rotateChannelCredential(
  work: ChannelWork,
  id: string,
  request: typeof fetch = fetch,
): Promise<ChannelCredential> {
  if (!validChannelId(id)) throw new Error("Invalid channel ID");
  const value = await exchange(work, "/api/admin/channels/credential/rotate", { id }, request);
  if (
    !record(value, ["id", "bearer"]) ||
    value.id !== id ||
    typeof value.bearer !== "string" ||
    !bearerPattern.test(value.bearer)
  )
    throw new Error("Invalid credential result");
  return { id, bearer: value.bearer };
}
export async function createChat(
  work: ChannelWork,
  channelId: string,
  chatId: string,
  request: typeof fetch = fetch,
): Promise<ChatResult> {
  if (!validChannelId(channelId) || !validChatId(chatId)) throw new Error("Invalid chat ID");
  const value = await exchange(work, "/api/admin/chats/create", { channelId, chatId }, request);
  if (
    !chatResult(value) ||
    value.channelId !== channelId ||
    value.chatId !== chatId ||
    value.agentIds.length !== 0
  )
    throw new Error("Invalid chat result");
  return value;
}
export async function replaceChatGrants(
  work: ChannelWork,
  channelId: string,
  chatId: string,
  agentIds: readonly string[],
  request: typeof fetch = fetch,
): Promise<ChatResult> {
  if (!validChannelId(channelId) || !validChatId(chatId) || !ids(agentIds))
    throw new Error("Invalid grants");
  const value = await exchange(
    work,
    "/api/admin/chats/grants/replace",
    { channelId, chatId, agentIds },
    request,
  );
  if (
    !chatResult(value) ||
    value.channelId !== channelId ||
    value.chatId !== chatId ||
    JSON.stringify(value.agentIds) !== JSON.stringify(agentIds)
  )
    throw new Error("Invalid grant result");
  return value;
}
export async function pageChats(
  work: ChannelWork,
  channelId: string,
  after: string | null,
  limit = 100,
  request: typeof fetch = fetch,
): Promise<ChatPage> {
  if (
    !validChannelId(channelId) ||
    (after !== null && !validChatId(after)) ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 100
  )
    throw new Error("Invalid page request");
  const value = await exchange(work, "/api/admin/chats/page", { channelId, after, limit }, request);
  if (
    !record(value, ["items", "nextAfter"]) ||
    !Array.isArray(value.items) ||
    value.items.length > limit ||
    !value.items.every(chat) ||
    !value.items.every((item, index, list) =>
      index === 0 ? after === null || after < item.id : list[index - 1].id < item.id,
    ) ||
    (value.nextAfter !== null &&
      (typeof value.nextAfter !== "string" ||
        value.items.length === 0 ||
        value.nextAfter !== value.items.at(-1)?.id))
  )
    throw new Error("Invalid chat page");
  return { items: value.items, nextAfter: value.nextAfter };
}
