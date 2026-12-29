import {
  oneOf,
  chat,
  session,
  root,
  object,
  string,
  part,
  pending,
  chatSummary,
  tool,
  request,
  answer,
  answers,
} from "./agent-state.ts";
import type { State, Fields, Turn, Part } from "./agent-state.ts";

// Unknown mutations invalidate the projection. No executable upstream reducer is used.
export function reduceState(state: State, action: Fields & { type: string }): State | undefined {
  const s = structuredClone(state);
  const a = action;
  if (root(s)) {
    if (a.type === "root/agentsChanged") {
      const next = { agents: a.agents };
      return root(next) ? next : undefined;
    }
    if (
      [
        "root/activeSessionsChanged",
        "root/terminalsChanged",
        "root/configChanged",
        "root/modelSourceRegisterRequested",
        "root/modelSourceSet",
        "root/modelSourceRemoved",
      ].includes(a.type)
    )
      return s;
    return;
  }
  if (session(s)) {
    switch (a.type) {
      case "session/ready":
        s.lifecycle = "ready";
        break;
      case "session/creationFailed":
        s.lifecycle = "failed";
        break;
      case "session/titleChanged":
        if (!string(a.title)) return;
        s.title = a.title;
        break;
      case "session/chatAdded": {
        const next = a.summary;
        if (!chatSummary(next, true)) return;
        if (s.chats.some((c) => c.resource === next.resource)) return;
        s.chats.push(next);
        break;
      }
      case "session/chatRemoved":
        if (!string(a.chat)) return;
        s.chats = s.chats.filter((c) => c.resource !== a.chat);
        s.inputNeeded = s.inputNeeded?.filter((p) => p.chat !== a.chat);
        if (s.defaultChat === a.chat) delete s.defaultChat;
        break;
      case "session/chatUpdated": {
        if (!string(a.chat) || !object(a.changes)) return;
        const changes = a.changes;
        s.chats = s.chats.map((c) =>
          c.resource === a.chat
            ? { ...c, ...changes, resource: c.resource, provider: c.provider }
            : c,
        );
        break;
      }
      case "session/defaultChatChanged":
        if (a.defaultChat !== undefined && !string(a.defaultChat)) return;
        s.defaultChat = a.defaultChat;
        break;
      case "session/inputNeededSet": {
        const next = a.request;
        if (!pending(next)) return;
        s.inputNeeded = [...(s.inputNeeded ?? []).filter((p) => p.id !== next.id), next];
        break;
      }
      case "session/inputNeededRemoved":
        if (!string(a.id)) return;
        s.inputNeeded = (s.inputNeeded ?? []).filter((p) => p.id !== a.id);
        break;
      case "session/isReadChanged":
        if (typeof a.isRead !== "boolean") return;
        s.status = a.isRead ? s.status | 32 : s.status & ~32;
        break;
      case "session/isArchivedChanged":
        if (typeof a.isArchived !== "boolean") return;
        s.status = a.isArchived ? s.status | 64 : s.status & ~64;
        break;
      case "session/chatsReordered":
      case "session/activityChanged":
      case "session/changesetsChanged":
      case "session/repositoriesChanged":
      case "session/serverToolsChanged":
      case "session/activeClientSet":
      case "session/activeClientRemoved":
      case "session/workingDirectorySet":
      case "session/workingDirectoryRemoved":
      case "session/workingDirectoryReplaced":
      case "session/configChanged":
      case "session/metaChanged":
        break;
      // Customization/authentication mutations need a new authoritative snapshot.
      default:
        return;
    }
    return session(s) ? s : undefined;
  }
  if (!chat(s)) return;
  const active = s.activeTurn;
  const matching = active && active.id === a.turnId;
  switch (a.type) {
    case "chat/turnStarted":
      if (!string(a.turnId) || !string(a.startedAt) || !object(a.message)) return;
      s.activeTurn = {
        id: a.turnId,
        startedAt: a.startedAt,
        message: a.message,
        responseParts: [],
      };
      s.status = (s.status & ~3) | 8;
      break;
    case "chat/responsePart":
      if (!string(a.turnId) || !part(a.part)) return;
      if (matching && a.part.kind !== "error") {
        const next = a.part;
        if (string(next.id) && active.responseParts.some((p) => p.id === next.id)) return;
        active.responseParts.push(next);
      }
      break;
    case "chat/delta":
    case "chat/reasoning": {
      if (!string(a.turnId) || !string(a.partId) || !string(a.content)) return;
      if (matching) {
        const found = active.responseParts.find((p) => p.id === a.partId);
        if (
          !found ||
          !string(found.content) ||
          found.kind !== (a.type === "chat/delta" ? "markdown" : "reasoning")
        )
          return;
        found.content += a.content;
        if (a.type === "chat/reasoning") {
          if (a.startedAt !== undefined) {
            if (!string(a.startedAt)) return;
            found.startedAt = a.startedAt;
          }
          if (a.duration !== undefined) {
            if (
              typeof a.duration !== "number" ||
              !Number.isSafeInteger(a.duration) ||
              a.duration < 0
            )
              return;
            found.duration = a.duration;
          }
        }
      }
      break;
    }
    case "chat/turnComplete":
    case "chat/turnCancelled":
    case "chat/error":
      if (
        !string(a.turnId) ||
        typeof a.duration !== "number" ||
        !Number.isFinite(a.duration) ||
        a.duration < 0
      )
        return;
      if (matching) {
        if (a.type === "chat/error") {
          if (!part(a.part) || a.part.kind !== "error") return;
          active.responseParts.push(a.part);
        }
        s.turns.push({
          ...active,
          state:
            a.type === "chat/error"
              ? "error"
              : a.type === "chat/turnComplete"
                ? "complete"
                : "cancelled",
          duration: a.duration,
        });
        s.turns = s.turns.slice(-64);
        delete s.activeTurn;
        s.status = (s.status & ~27) | (a.type === "chat/error" ? 2 : 1);
      }
      break;
    case "chat/truncated": {
      if (a.turnId !== undefined && !string(a.turnId)) return;
      const index = s.turns.findIndex((t) => t.id === a.turnId);
      s.turns = a.turnId === undefined ? [] : index < 0 ? s.turns : s.turns.slice(0, index + 1);
      delete s.activeTurn;
      s.status = (s.status & ~27) | 1;
      break;
    }
    case "chat/turnResume": {
      const prior = s.turns.find((t) => t.id === a.turnId);
      if (
        !prior ||
        prior !== s.turns.at(-1) ||
        prior.state !== "error" ||
        prior.responseParts.at(-1)?.kind !== "error" ||
        prior.responseParts.at(-1)?.resumable !== true ||
        !string(prior.startedAt)
      )
        return;
      s.activeTurn = { ...prior, startedAt: prior.startedAt ?? "" };
      s.turns = s.turns.filter((t) => t !== prior);
      s.status = (s.status & ~27) | 8;
      break;
    }
    case "chat/usage":
      if (!string(a.turnId) || !object(a.usage)) return;
      if (matching) active.usage = a.usage;
      break;
    case "chat/inputRequested": {
      if (!request(a.request)) return;
      const incoming = a.request;
      const prior = active?.responseParts.find(
        (p) =>
          p.kind === "inputRequest" &&
          object(p.request) &&
          p.request.id === incoming.id &&
          p.response === undefined,
      );
      if (prior && object(prior.request)) {
        prior.request = {
          ...incoming,
          ...(incoming.answers === undefined && prior.request.answers !== undefined
            ? { answers: prior.request.answers }
            : {}),
        };
      } else if (active) active.responseParts.push({ kind: "inputRequest", request: incoming });
      break;
    }
    case "chat/inputCompleted":
      if (
        !string(a.requestId) ||
        !oneOf(a.response, ["accept", "decline", "cancel"]) ||
        (a.answers !== undefined && !answers(a.answers))
      )
        return;
      for (const t of [...s.turns, ...(active ? [active] : [])])
        for (const p of t.responseParts)
          if (
            p.kind === "inputRequest" &&
            object(p.request) &&
            p.request.id === a.requestId &&
            p.response === undefined
          ) {
            p.response = a.response;
            if (a.answers !== undefined) p.request.answers = a.answers;
          }
      break;
    case "chat/inputAnswerChanged":
      if (
        !string(a.requestId) ||
        !string(a.questionId) ||
        (a.answer !== undefined && !answer(a.answer))
      )
        return;
      for (const t of [...s.turns, ...(active ? [active] : [])])
        for (const p of t.responseParts)
          if (
            p.kind === "inputRequest" &&
            object(p.request) &&
            p.request.id === a.requestId &&
            p.response === undefined
          ) {
            const next = object(p.request.answers) ? { ...p.request.answers } : {};
            if (a.answer === undefined) delete next[a.questionId];
            else
              Object.defineProperty(next, a.questionId, {
                value: a.answer,
                enumerable: true,
                configurable: true,
                writable: true,
              });
            p.request.answers = next;
          }
      break;
    case "chat/isReadChanged":
      if (typeof a.isRead !== "boolean") return;
      s.status = a.isRead ? s.status | 32 : s.status & ~32;
      break;
    case "chat/isArchivedChanged":
      if (typeof a.isArchived !== "boolean") return;
      s.status = a.isArchived ? s.status | 64 : s.status & ~64;
      break;
    case "chat/activityChanged":
    case "chat/backgroundWorkSet":
    case "chat/backgroundWorkRemoved":
    case "chat/movableChanged":
    case "chat/changesetsChanged":
    case "chat/repositoriesChanged":
    case "chat/canvasesChanged":
    case "chat/workingDirectorySet":
    case "chat/workingDirectoryRemoved":
    case "chat/pendingMessageSet":
    case "chat/pendingMessageRemoved":
    case "chat/queuedMessagesReordered":
    case "chat/draftChanged":
    case "chat/configChanged":
      break;
    default:
      if (!a.type.startsWith("chat/toolCall") || !reduceTool(active, a)) return;
  }
  return chat(s) ? s : undefined;
}
function reduceTool(turn: Turn | undefined, a: Fields & { type: string }): boolean {
  if (!string(a.turnId) || !string(a.toolCallId)) return false;
  if (!turn || turn.id !== a.turnId) return true;
  if (a.type === "chat/toolCallStart") {
    if (!string(a.toolName) || !string(a.displayName)) return false;
    turn.responseParts.push({
      kind: "toolCall",
      toolCall: {
        toolCallId: a.toolCallId,
        toolName: a.toolName,
        displayName: a.displayName,
        status: "streaming",
        ...(a.contributor ? { contributor: a.contributor } : {}),
      },
    });
    return true;
  }
  const p: Part | undefined = turn.responseParts.find(
    (p) => p.kind === "toolCall" && object(p.toolCall) && p.toolCall.toolCallId === a.toolCallId,
  );
  if (!p || !object(p.toolCall)) return false;
  const t = p.toolCall;
  switch (a.type) {
    case "chat/toolCallDelta":
      if (a.content !== undefined && !string(a.content)) return false;
      t.partialInput =
        (string(t.partialInput) ? t.partialInput : "") + (string(a.content) ? a.content : "");
      if (a.invocationMessage !== undefined) t.invocationMessage = a.invocationMessage;
      break;
    case "chat/toolCallReady":
      t.invocationMessage = a.invocationMessage;
      t.toolInput = a.toolInput;
      t.status = a.confirmed ? "running" : "pending-confirmation";
      t.confirmed = a.confirmed;
      if (a.contributor) {
        if (
          object(t.contributor) &&
          t.contributor.kind === "client" &&
          (!object(a.contributor) ||
            a.contributor.kind !== "client" ||
            a.contributor.clientId !== t.contributor.clientId)
        )
          return false;
        t.contributor = a.contributor;
      }
      break;
    case "chat/toolCallConfirmed":
      if (typeof a.approved !== "boolean") return false;
      t.status = a.approved ? "running" : "cancelled";
      t.confirmed = a.confirmed;
      t.reason = a.reason;
      if (string(a.editedToolInput)) t.toolInput = a.editedToolInput;
      break;
    case "chat/toolCallComplete":
      if (!object(a.result)) return false;
      p.toolCall = {
        ...t,
        ...a.result,
        status: a.requiresResultConfirmation ? "pending-result-confirmation" : "completed",
      };
      return tool(p.toolCall);
    case "chat/toolCallResultConfirmed":
      if (typeof a.approved !== "boolean") return false;
      t.status = a.approved ? "completed" : "cancelled";
      if (!a.approved) t.reason = "result-denied";
      break;
    case "chat/toolCallAuthRequired":
      t.status = "auth-required";
      t.auth = a.auth;
      break;
    case "chat/toolCallAuthResolved":
      t.status = "running";
      delete t.auth;
      break;
    case "chat/toolCallContentChanged":
      if (!Array.isArray(a.content)) return false;
      t.content = a.content;
      break;
    default:
      return false;
  }
  return tool(t);
}
