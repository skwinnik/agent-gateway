import { createHash, randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { performance } from "node:perf_hooks";
import type { ChannelStore } from "./registry-store.ts";
import { declaredBody, exact, jsonContent, rawField, readBody, reply } from "./registry-http.ts";

const channelId = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const chatId = /^[A-Za-z0-9._:-]+$/;
const agentId = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const validChannel = (value: unknown): value is string =>
  typeof value === "string" && value.length <= 64 && channelId.test(value);
const validChat = (value: unknown): value is string =>
  typeof value === "string" && value.length <= 128 && chatId.test(value);
const validAgent = (value: unknown): value is string =>
  typeof value === "string" && agentId.test(value);
const validToken = (value: string): boolean =>
  /^[A-Za-z0-9_-]{43}$/.test(value) &&
  Buffer.from(value, "base64url").toString("base64url") === value;
const verifier = (token: string): string =>
  createHash("sha256").update(token, "ascii").digest("hex");
const live = (
  signal: AbortSignal,
  response: ServerResponse,
  deadline: number,
  stopping: () => boolean,
  current?: { isCurrent(): boolean },
): boolean =>
  !signal.aborted &&
  !response.destroyed &&
  !response.writableEnded &&
  !stopping() &&
  performance.now() < deadline &&
  (current === undefined || current.isCurrent());
const releaseUnfinishedBody = (request: IncomingMessage, response: ServerResponse): void => {
  if (!request.complete) {
    request.pause();
    response.shouldKeepAlive = false;
  }
};

export const channelAdminRoutes = new Map<
  string,
  "list" | "createChannel" | "setChannelState" | "rotate" | "createChat" | "page" | "grants"
>([
  ["GET /api/admin/channels", "list"],
  ["POST /api/admin/channels/create", "createChannel"],
  ["POST /api/admin/channels/state", "setChannelState"],
  ["POST /api/admin/channels/credential/rotate", "rotate"],
  ["POST /api/admin/chats/create", "createChat"],
  ["POST /api/admin/chats/page", "page"],
  ["POST /api/admin/chats/grants/replace", "grants"],
] as const);

export async function handleChannelAdmin(input: {
  request: IncomingMessage;
  response: ServerResponse;
  signal: AbortSignal;
  current: { isCurrent(): boolean };
  adminHost: string;
  store: ChannelStore;
  deadline: number;
  stopping: () => boolean;
}): Promise<void> {
  const { request, response, signal, current, adminHost, store, deadline, stopping } = input;
  const action = channelAdminRoutes.get(`${request.method} ${request.url}`);
  if (!action) {
    reply(response, 404);
    return;
  }
  if (!live(signal, response, deadline, stopping, current)) {
    reply(response, current.isCurrent() ? 503 : 403);
    return;
  }
  if (action === "list" && declaredBody(request)) {
    response.shouldKeepAlive = false;
    reply(response, 400);
    return;
  }
  if (
    action !== "list" &&
    (rawField(request, "origin") !== `https://${adminHost}` || !jsonContent(request))
  ) {
    response.shouldKeepAlive = false;
    reply(response, 403);
    return;
  }
  let body: unknown;
  if (action !== "list") {
    try {
      body = await readBody(request, response, 65536, signal);
    } catch {
      reply(
        response,
        current.isCurrent() ? (live(signal, response, deadline, stopping) ? 400 : 503) : 403,
      );
      return;
    }
  }
  if (!live(signal, response, deadline, stopping, current)) {
    reply(response, current.isCurrent() ? 503 : 403);
    return;
  }
  if (action === "createChannel" || action === "setChannelState") {
    if (
      !exact(body, ["id", "enabled"]) ||
      !validChannel(body.id) ||
      typeof body.enabled !== "boolean"
    ) {
      reply(response, 400);
      return;
    }
  } else if (action === "rotate") {
    if (!exact(body, ["id"]) || !validChannel(body.id)) {
      reply(response, 400);
      return;
    }
  } else if (action === "createChat") {
    if (
      !exact(body, ["channelId", "chatId"]) ||
      !validChannel(body.channelId) ||
      !validChat(body.chatId)
    ) {
      reply(response, 400);
      return;
    }
  } else if (action === "page") {
    if (
      !exact(body, ["channelId", "after", "limit"]) ||
      !validChannel(body.channelId) ||
      !(body.after === null || validChat(body.after)) ||
      typeof body.limit !== "number" ||
      !Number.isInteger(body.limit) ||
      body.limit < 1 ||
      body.limit > 100
    ) {
      reply(response, 400);
      return;
    }
  } else if (action === "grants") {
    if (
      !exact(body, ["channelId", "chatId", "agentIds"]) ||
      !validChannel(body.channelId) ||
      !validChat(body.chatId) ||
      !Array.isArray(body.agentIds) ||
      body.agentIds.length > 64 ||
      !body.agentIds.every(validAgent) ||
      new Set(body.agentIds).size !== body.agentIds.length
    ) {
      reply(response, 400);
      return;
    }
  }
  try {
    const result = store.transaction((tx) => {
      if (!live(signal, response, deadline, stopping, current)) throw new Error("Unavailable");
      if (action === "list") return { status: 200, value: tx.listChannels() };
      if (
        action === "createChannel" &&
        exact(body, ["id", "enabled"]) &&
        typeof body.id === "string" &&
        typeof body.enabled === "boolean"
      )
        return { status: 200, value: tx.createChannel({ id: body.id, enabled: body.enabled }) };
      if (
        action === "setChannelState" &&
        exact(body, ["id", "enabled"]) &&
        typeof body.id === "string" &&
        typeof body.enabled === "boolean"
      )
        return { status: 200, value: tx.setChannelState({ id: body.id, enabled: body.enabled }) };
      if (action === "rotate" && exact(body, ["id"]) && typeof body.id === "string") {
        const bearer = randomBytes(32).toString("base64url");
        return {
          status: 200,
          value: tx.rotateChannelCredential({ id: body.id, verifier: verifier(bearer) })
            ? { id: body.id, bearer }
            : null,
        };
      }
      if (
        action === "createChat" &&
        exact(body, ["channelId", "chatId"]) &&
        typeof body.channelId === "string" &&
        typeof body.chatId === "string"
      )
        return {
          status: 200,
          value: tx.createChat({ channelId: body.channelId, chatId: body.chatId }),
        };
      if (
        action === "page" &&
        exact(body, ["channelId", "after", "limit"]) &&
        typeof body.channelId === "string" &&
        (body.after === null || typeof body.after === "string") &&
        typeof body.limit === "number"
      )
        return {
          status: 200,
          value: tx.pageChats({ channelId: body.channelId, after: body.after, limit: body.limit }),
        };
      if (
        action === "grants" &&
        exact(body, ["channelId", "chatId", "agentIds"]) &&
        typeof body.channelId === "string" &&
        typeof body.chatId === "string" &&
        Array.isArray(body.agentIds)
      )
        return {
          status: 200,
          value: tx.replaceChatGrants({
            channelId: body.channelId,
            chatId: body.chatId,
            agentIds: body.agentIds,
          }),
        };
      throw new Error("Invalid request");
    });
    if (!live(signal, response, deadline, stopping, current)) {
      reply(response, current.isCurrent() ? 503 : 403);
      return;
    }
    if (result.value === null) {
      reply(response, 409);
      return;
    }
    if (
      action === "page" &&
      typeof result.value === "object" &&
      result.value !== null &&
      "items" in result.value &&
      "nextAfter" in result.value &&
      Array.isArray(result.value.items)
    ) {
      const page = result.value;
      while (Buffer.byteLength(JSON.stringify(page)) > 131072 && page.items.length > 0) {
        page.items.pop();
        page.nextAfter = page.items.at(-1)?.id ?? null;
      }
      if (page.items.length === 0 && Buffer.byteLength(JSON.stringify(page)) > 131072) {
        reply(response, 503);
        return;
      }
    }
    reply(response, result.status, result.value);
  } catch {
    reply(response, current.isCurrent() ? 503 : 403);
  }
}

export function createChannelAccessHandler(store: ChannelStore) {
  let active = 0;
  return async (
    request: IncomingMessage,
    response: ServerResponse,
    signal: AbortSignal,
    deadline: number,
    stopping: () => boolean,
  ): Promise<void> => {
    if (active >= 64) {
      reply(response, 503);
      return;
    }
    active++;
    try {
      const authorization = rawField(request, "authorization");
      const token = authorization?.startsWith("Bearer ") ? authorization.slice(7) : "";
      if (!validToken(token)) {
        releaseUnfinishedBody(request, response);
        reply(response, 401);
        return;
      }
      if (!jsonContent(request)) {
        releaseUnfinishedBody(request, response);
        reply(response, 400);
        return;
      }
      let body: unknown;
      try {
        body = await readBody(request, response, 2048, signal);
      } catch {
        releaseUnfinishedBody(request, response);
        reply(response, live(signal, response, deadline, stopping) ? 400 : 503);
        return;
      }
      if (!live(signal, response, deadline, stopping)) {
        reply(response, 503);
        return;
      }
      if (
        !exact(body, ["destination", "agentId"]) &&
        !exact(body, ["destination", "agentId", "topic"])
      ) {
        reply(response, 400);
        return;
      }
      if (
        !validChat(body.destination) ||
        !validAgent(body.agentId) ||
        ("topic" in body &&
          (!exact(body.topic, ["id", "parentChatId"]) ||
            !validChat(body.topic.id) ||
            !validChat(body.topic.parentChatId) ||
            body.destination !== body.topic.parentChatId))
      ) {
        reply(response, 400);
        return;
      }
      const destination = body.destination;
      const agentId = body.agentId;
      const topic =
        "topic" in body &&
        exact(body.topic, ["id", "parentChatId"]) &&
        typeof body.topic.id === "string" &&
        typeof body.topic.parentChatId === "string"
          ? { id: body.topic.id, parentChatId: body.topic.parentChatId }
          : undefined;
      const decision = store.transaction((tx) => {
        if (!live(signal, response, deadline, stopping)) throw new Error("Unavailable");
        return tx.checkChannelAccess({
          verifier: verifier(token),
          destination,
          agentId,
          ...(topic === undefined ? {} : { topic }),
        });
      });
      if (!live(signal, response, deadline, stopping)) {
        reply(response, 503);
        return;
      }
      if (decision === "unauthorized") reply(response, 401);
      else if (decision === "conflict") reply(response, 409);
      else reply(response, 200, { allowed: decision !== "denied" });
    } catch {
      reply(response, 503);
    } finally {
      active--;
    }
  };
}
