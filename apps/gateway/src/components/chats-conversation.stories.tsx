import { thread } from "../catalog/thread";

export default { title: "Pages/Chats/Conversation" };

export const History = thread("stopped");

export const StreamingReply = { name: "Streaming reply", ...thread("running") };

export const Queued = thread("running", "web", { queued: true });

export const PermissionRequested = {
  name: "Permission requested",
  ...thread("awaiting_permission"),
};

export const ExternalNoWorkspace = {
  name: "External without workspace",
  ...thread("stopped", "web", { workspace: "scratch" }),
};

export const BuiltInHostPath = {
  name: "Built-in with host path",
  ...thread("stopped", "web", {
    runtimeId: "builtin:pi",
    workspace:
      "/srv/workspaces/development/gateway/integration-tests/automation/long-running-release-verification",
  }),
};

export const TelegramReadOnly = { name: "Telegram read-only", ...thread("stopped", "telegram") };

export const WebFreshSession = {
  name: "Fresh web session",
  ...thread("awaiting_context", "web", { runtimeId: "builtin:pi" }),
};

export const TelegramFreshSession = {
  name: "Fresh Telegram session",
  ...thread("awaiting_context", "telegram", { runtimeId: "pi" }),
};

export const TelegramPendingEdit = {
  name: "Telegram edit pending",
  ...thread("stopped", "telegram", { delivery: "pending" }),
};

export const TelegramInterruptedEdit = {
  name: "Telegram edit interrupted",
  ...thread("stopped", "telegram", { delivery: "unknown" }),
};

export const FailedTurn = { name: "Failed turn", ...thread("failed") };

export const BuiltInAuthentication = {
  name: "Built-in authentication failed",
  ...thread("failed", "web", { runtimeId: "builtin:pi" }),
};

export const ExternalPiAuthentication = {
  name: "External Pi authentication failed",
  ...thread("failed", "web", { runtimeId: "pi" }),
};
