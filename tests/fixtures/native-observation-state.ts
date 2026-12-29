import type { WireObject } from "./tunnel-native-peer.ts";

// Hand-authored from pinned09 channels-{root,session,chat}/{state,actions}.ts,
// common/{commands,actions,state}.ts at 47e5e83367002182b13cbd5acb6587790edda77a.
// This is scripted authoritative fixture state, never a production reducer.
export const root = "ahp-root://";
export const session = "ahp-session:/native";
export const idleChat = "ahp-chat:/idle";
export const activeChat = "ahp-chat:/worker";
export const stamp = "2026-01-01T00:00:00.000Z";
export function backend(capabilities?: WireObject): WireObject {
  return {
    provider: "native",
    displayName: "Native fixture",
    description: "Independent fixture",
    models: [],
    ...(capabilities ? { capabilities } : {}),
  };
}
export function chat(resource = activeChat, active = true): WireObject {
  return {
    resource,
    title: "Worker",
    status: active ? 8 : 1,
    modifiedAt: stamp,
    turns: [],
    ...(active
      ? {
          activeTurn: {
            id: "turn-native",
            startedAt: stamp,
            message: { text: "Synthetic job", origin: { kind: "user" } },
            responseParts: [{ kind: "markdown", id: "part-native", content: "partial" }],
          },
        }
      : {}),
  };
}
export function summary(
  resource = session,
  compact = true,
  chats = [idleChat, activeChat],
): WireObject {
  return {
    resource,
    provider: "native",
    title: "Native session",
    status: 1,
    createdAt: stamp,
    modifiedAt: stamp,
    defaultChat: chats[0],
    ...(compact
      ? {
          chats: chats.map((uri, index) => ({
            resource: uri,
            title: "Chat",
            status: index === 0 ? 1 : 8,
          })),
        }
      : {}),
  };
}
export function sessionState(
  chats = [idleChat, activeChat],
  pending: WireObject[] = [],
): WireObject {
  return {
    provider: "native",
    title: "Native session",
    status: 1,
    lifecycle: "ready",
    activeClients: [],
    chats: chats.map((uri, index) => ({
      resource: uri,
      title: "Chat",
      status: index === 0 ? 1 : 8,
      modifiedAt: stamp,
    })),
    defaultChat: chats[0],
    inputNeeded: pending,
  };
}
export const pendingKinds = [
  "question",
  "approval",
  "result",
  "authentication",
  "delegation",
] as const;
export type PendingKind = (typeof pendingKinds)[number];
export function pendingInput(kind: PendingKind): WireObject {
  const base = { id: `session-request-${kind}`, chat: activeChat };
  if (kind === "question")
    return {
      ...base,
      kind: "chatInput",
      request: {
        id: "question-request",
        questions: [{ id: "question-1", kind: "text", message: "Synthetic question" }],
      },
    };
  const tool = {
    toolCallId: `tool-${kind}`,
    toolName: "fixture",
    displayName: "Fixture",
    invocationMessage: "Synthetic tool",
  };
  const confirmed = { confirmed: "not-needed" };
  if (kind === "authentication")
    return {
      ...base,
      kind: "toolAuthentication",
      turnId: "turn-native",
      toolCall: {
        ...tool,
        ...confirmed,
        status: "auth-required",
        contributor: { kind: "mcp", customizationId: "fixture-server" },
        auth: { reason: "required", resource: { resource: "https://synthetic.invalid" } },
      },
    };
  if (kind === "delegation")
    return {
      ...base,
      kind: "toolClientExecution",
      turnId: "turn-native",
      clientId: "local-owner",
      toolCall: {
        ...tool,
        ...confirmed,
        status: "running",
        contributor: { kind: "client", clientId: "local-owner" },
      },
    };
  return {
    ...base,
    kind: "toolConfirmation",
    turnId: "turn-native",
    toolCall: {
      ...tool,
      status: kind === "approval" ? "pending-confirmation" : "pending-result-confirmation",
      ...(kind === "result"
        ? { ...confirmed, success: true, pastTenseMessage: "Synthetic result" }
        : {}),
    },
  };
}
export function action(channel: string, serverSeq: number, value: WireObject): WireObject {
  return { channel, serverSeq, action: value };
}
export function delta(serverSeq: number, content = `-${serverSeq}`): WireObject {
  return action(activeChat, serverSeq, {
    type: "chat/delta",
    turnId: "turn-native",
    partId: "part-native",
    content,
  });
}

export function exactFrame(message: WireObject, bytes: number): WireObject {
  const base = { ...message, _meta: { padding: "" } };
  const overhead = Buffer.byteLength(JSON.stringify(base));
  if (bytes < overhead) throw new Error("Requested frame is smaller than its envelope");
  return { ...message, _meta: { padding: "x".repeat(bytes - overhead) } };
}
