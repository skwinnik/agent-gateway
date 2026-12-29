import {
  array,
  checkedState,
  integer,
  isChatSummary,
  isInputAnswer,
  isInputAnswers,
  isInputRequest,
  isMessage,
  isPart,
  isPending,
  isRoot,
  isTool,
  nonempty,
  record,
  string,
} from "./observation-types.ts";
import type { ObjectValue, ObservationState } from "./observation-types.ts";

// Only locally produced observation mutations are accepted. No wire dispatch path.
export function reduceObservation(
  channel: string,
  state: ObservationState,
  action: unknown,
): ObservationState {
  if (
    !record(action) ||
    !string(action.type) ||
    !action.type.startsWith(
      channel === "ahp-root://"
        ? "root/"
        : channel.startsWith("ahp-session:/")
          ? "session/"
          : "chat/",
    )
  )
    throw new Error("Invalid observation action");
  const next: Record<string, unknown> = { ...state };
  const fail = (): never => {
    throw new Error("Invalid observation action");
  };
  const objects = (value: unknown): readonly ObjectValue[] =>
    array(value, record) ? value : fail();
  const text = (value: unknown): string => (string(value) ? value : fail());
  const active = record(state.activeTurn) ? state.activeTurn : undefined;
  const matching = (): ObjectValue => (active && active.id === action.turnId ? active : fail());
  switch (action.type) {
    case "root/agentsChanged":
      if (!isRoot({ agents: action.agents })) fail();
      next.agents = action.agents;
      break;
    case "root/activeSessionsChanged":
      if (!integer(action.activeSessions)) fail();
      next.activeSessions = action.activeSessions;
      break;
    case "session/ready":
      next.lifecycle = "ready";
      delete next.creationError;
      break;
    case "session/creationFailed":
      if (!record(action.error) || !string(action.error.errorType) || !string(action.error.message))
        fail();
      next.lifecycle = "failed";
      next.creationError = action.error;
      break;
    case "session/titleChanged":
      next.title = text(action.title);
      break;
    case "session/inputNeededSet": {
      if (!isPending(action.request)) return fail();
      const request = action.request;
      next.inputNeeded = [
        ...objects(state.inputNeeded ?? []).filter((r) => r.id !== request.id),
        request,
      ];
      break;
    }
    case "session/inputNeededRemoved":
      if (!nonempty(action.id)) fail();
      next.inputNeeded = objects(state.inputNeeded ?? []).filter((r) => r.id !== action.id);
      break;
    case "session/chatAdded":
      if (!isChatSummary(action.summary)) fail();
      next.chats = [...objects(state.chats), action.summary];
      break;
    case "session/chatRemoved":
      if (!nonempty(action.chat)) fail();
      next.chats = objects(state.chats).filter((c) => c.resource !== action.chat);
      next.inputNeeded = objects(state.inputNeeded ?? []).filter((r) => r.chat !== action.chat);
      if (state.defaultChat === action.chat) delete next.defaultChat;
      break;
    case "session/chatUpdated":
      if (!record(action.changes) || !nonempty(action.chat)) return fail();
      {
        const changes = action.changes;
        next.chats = objects(state.chats).map((c) =>
          c.resource === action.chat ? { ...c, ...changes, resource: c.resource } : c,
        );
      }
      break;
    case "session/chatsReordered": {
      if (!array(action.chats, string)) return fail();
      const chats = objects(state.chats);
      if (action.chats.length !== chats.length || new Set(action.chats).size !== chats.length)
        fail();
      next.chats = action.chats.map((id) => chats.find((c) => c.resource === id) ?? fail());
      break;
    }
    case "session/defaultChatChanged":
      next.defaultChat = action.defaultChat;
      break;
    case "session/activityChanged":
    case "chat/activityChanged":
      if (action.activity !== undefined && !string(action.activity)) fail();
      next.activity = action.activity;
      break;
    case "session/isReadChanged":
    case "chat/isReadChanged":
    case "session/isArchivedChanged":
    case "chat/isArchivedChanged": {
      const read = action.type.endsWith("isReadChanged");
      const enabled = read ? action.isRead : action.isArchived;
      if (typeof enabled !== "boolean" || !integer(state.status)) return fail();
      const bit = read ? 32 : 64;
      next.status = enabled ? state.status | bit : state.status & ~bit;
      break;
    }
    case "chat/turnStarted":
      if (
        !nonempty(action.turnId) ||
        !string(action.startedAt) ||
        !isMessage(action.message) ||
        active
      )
        fail();
      next.activeTurn = {
        id: action.turnId,
        startedAt: action.startedAt,
        message: action.message,
        responseParts: [],
      };
      next.status = 8;
      break;
    case "chat/responsePart": {
      const turn = matching();
      if (!isPart(action.part) || action.part.kind === "error") fail();
      next.activeTurn = { ...turn, responseParts: [...objects(turn.responseParts), action.part] };
      break;
    }
    case "chat/delta":
    case "chat/reasoning": {
      const turn = matching();
      if (!nonempty(action.partId) || !string(action.content)) return fail();
      let found = false;
      const parts = objects(turn.responseParts).map((p) => {
        if (p.id !== action.partId) return p;
        if (
          p.kind !== (action.type === "chat/delta" ? "markdown" : "reasoning") ||
          !string(p.content)
        )
          return fail();
        found = true;
        return { ...p, content: p.content + action.content };
      });
      if (!found) fail();
      next.activeTurn = { ...turn, responseParts: parts };
      break;
    }
    case "chat/toolCallStart": {
      const turn = matching();
      const tool = {
        toolCallId: action.toolCallId,
        toolName: action.toolName,
        displayName: action.displayName,
        intention: action.intention,
        contributor: action.contributor,
        status: "streaming",
      };
      if (
        !isTool(tool) ||
        objects(turn.responseParts).some(
          (p) => record(p.toolCall) && p.toolCall.toolCallId === tool.toolCallId,
        )
      )
        fail();
      next.activeTurn = {
        ...turn,
        responseParts: [...objects(turn.responseParts), { kind: "toolCall", toolCall: tool }],
      };
      break;
    }
    case "chat/toolCallDelta":
    case "chat/toolCallReady":
    case "chat/toolCallConfirmed":
    case "chat/toolCallAuthRequired":
    case "chat/toolCallAuthResolved":
    case "chat/toolCallComplete":
    case "chat/toolCallResultConfirmed":
    case "chat/toolCallContentChanged": {
      const turn = matching();
      let found = false;
      const parts = objects(turn.responseParts).map((part) => {
        if (
          part.kind !== "toolCall" ||
          !record(part.toolCall) ||
          part.toolCall.toolCallId !== action.toolCallId
        )
          return part;
        found = true;
        const tool: Record<string, unknown> = { ...part.toolCall };
        switch (action.type) {
          case "chat/toolCallDelta":
            if (tool.status !== "streaming") return fail();
            if (action.content !== undefined)
              tool.partialInput = text(tool.partialInput ?? "") + text(action.content);
            if (action.invocationMessage !== undefined)
              tool.invocationMessage = action.invocationMessage;
            break;
          case "chat/toolCallReady":
            if (tool.status !== "streaming" && tool.status !== "running") return fail();
            tool.invocationMessage = action.invocationMessage;
            tool.toolInput = action.toolInput;
            tool.confirmationTitle = action.confirmationTitle;
            tool.options = action.options;
            tool.status = action.confirmed === undefined ? "pending-confirmation" : "running";
            tool.confirmed = action.confirmed;
            break;
          case "chat/toolCallConfirmed":
            if (tool.status !== "pending-confirmation" || typeof action.approved !== "boolean")
              return fail();
            tool.status = action.approved ? "running" : "cancelled";
            if (action.approved) {
              tool.confirmed = action.confirmed;
              if (action.editedToolInput !== undefined) tool.toolInput = action.editedToolInput;
            } else {
              tool.reason = action.reason;
              tool.reasonMessage = action.reasonMessage;
            }
            break;
          case "chat/toolCallAuthRequired":
            if (tool.status !== "running") return fail();
            tool.status = "auth-required";
            tool.auth = action.auth;
            break;
          case "chat/toolCallAuthResolved":
            if (tool.status !== "auth-required") return fail();
            tool.status = "running";
            delete tool.auth;
            break;
          case "chat/toolCallComplete":
            if (
              !record(action.result) ||
              (tool.status !== "running" && tool.status !== "auth-required")
            )
              return fail();
            if (tool.status === "auth-required" && action.result.success !== false) return fail();
            tool.status =
              tool.status === "auth-required"
                ? "completed"
                : action.requiresResultConfirmation === true
                  ? "pending-result-confirmation"
                  : "completed";
            tool.success = action.result.success;
            tool.pastTenseMessage = action.result.pastTenseMessage;
            tool.content = action.result.content;
            tool.error = action.result.error;
            break;
          case "chat/toolCallResultConfirmed":
            if (
              tool.status !== "pending-result-confirmation" ||
              typeof action.approved !== "boolean"
            )
              return fail();
            tool.status = action.approved ? "completed" : "cancelled";
            if (!action.approved) tool.reason = "result-denied";
            break;
          case "chat/toolCallContentChanged":
            if (tool.status !== "running" || !Array.isArray(action.content)) return fail();
            tool.content = action.content;
            break;
        }
        if (!isTool(tool)) return fail();
        return { ...part, toolCall: tool };
      });
      if (!found) fail();
      next.activeTurn = { ...turn, responseParts: parts };
      break;
    }
    case "chat/inputCompleted":
    case "chat/inputAnswerChanged": {
      const turn = active ?? fail();
      if (!nonempty(action.requestId)) fail();
      const completed = action.type === "chat/inputCompleted";
      if (completed) {
        if (
          !["accept", "decline", "cancel"].includes(String(action.response)) ||
          (action.answers !== undefined && !isInputAnswers(action.answers))
        )
          fail();
      } else if (
        !nonempty(action.questionId) ||
        (action.answer !== undefined && !isInputAnswer(action.answer))
      )
        fail();
      let found = false;
      next.activeTurn = {
        ...turn,
        responseParts: objects(turn.responseParts).map((part) => {
          if (
            part.kind !== "inputRequest" ||
            !record(part.request) ||
            part.request.id !== action.requestId ||
            part.response !== undefined
          )
            return part;
          found = true;
          if (completed)
            return {
              ...part,
              request: {
                ...part.request,
                ...(action.answers === undefined ? {} : { answers: action.answers }),
              },
              response: action.response,
            };
          const answers: Record<string, unknown> = {
            ...(record(part.request.answers) ? part.request.answers : {}),
          };
          const questionId = text(action.questionId);
          if (action.answer === undefined) delete answers[questionId];
          else
            Object.defineProperty(answers, questionId, {
              value: action.answer,
              enumerable: true,
              configurable: true,
              writable: true,
            });
          return { ...part, request: { ...part.request, answers } };
        }),
      };
      if (!found) fail();
      break;
    }
    case "chat/turnComplete":
    case "chat/turnCancelled":
    case "chat/error": {
      if (
        !nonempty(action.turnId) ||
        typeof action.duration !== "number" ||
        !Number.isFinite(action.duration) ||
        action.duration < 0
      )
        fail();
      // A late terminal transition cannot finish a different active turn.
      if (!active || active.id !== action.turnId) return state;
      const parts = objects(active.responseParts);
      if (action.type === "chat/error" && (!isPart(action.part) || action.part.kind !== "error"))
        fail();
      next.turns = [
        ...objects(state.turns),
        {
          ...active,
          duration: action.duration,
          state:
            action.type === "chat/turnComplete"
              ? "complete"
              : action.type === "chat/turnCancelled"
                ? "cancelled"
                : "error",
          responseParts: action.type === "chat/error" ? [...parts, action.part] : parts,
        },
      ];
      delete next.activeTurn;
      next.status = action.type === "chat/error" ? 2 : 1;
      break;
    }
    case "chat/truncated": {
      const turns = objects(state.turns);
      const index =
        action.turnId === undefined ? -1 : turns.findIndex((t) => t.id === action.turnId);
      if (action.turnId !== undefined && (!nonempty(action.turnId) || index < 0)) fail();
      next.turns = turns.slice(0, index + 1);
      delete next.activeTurn;
      next.status = 1;
      break;
    }
    case "chat/inputRequested": {
      const turn = active ?? fail();
      if (!isInputRequest(action.request)) return fail();
      const request = action.request;
      let found = false;
      const parts = objects(turn.responseParts).map((part) => {
        if (
          part.kind !== "inputRequest" ||
          !record(part.request) ||
          part.request.id !== request.id ||
          part.response !== undefined
        )
          return part;
        found = true;
        return {
          ...part,
          request: {
            ...request,
            ...(request.answers === undefined && part.request.answers !== undefined
              ? { answers: part.request.answers }
              : {}),
          },
        };
      });
      if (!found) parts.push({ kind: "inputRequest", request });
      next.activeTurn = {
        ...turn,
        responseParts: parts,
      };
      break;
    }
    default:
      fail();
  }
  if (channel.startsWith("ahp-chat:/") && record(next.activeTurn)) {
    const pending = objects(next.activeTurn.responseParts).some(
      (part) =>
        (part.kind === "inputRequest" && part.response === undefined) ||
        (part.kind === "toolCall" &&
          record(part.toolCall) &&
          ["pending-confirmation", "pending-result-confirmation", "auth-required"].includes(
            String(part.toolCall.status),
          )),
    );
    const flags = integer(next.status) ? next.status & (32 | 64) : 0;
    next.status = (pending ? 24 : 8) | flags;
  }
  return checkedState(channel, next);
}
