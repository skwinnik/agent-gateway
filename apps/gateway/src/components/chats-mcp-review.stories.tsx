import { thread } from "../catalog/thread";

export default { title: "Pages/Chats/MCP review" };

export const Pending = thread("awaiting_permission", "web", {
  runtimeId: "builtin:pi",
  review: "pending",
});

export const Telegram = thread("awaiting_permission", "telegram", { review: "pending" });

export const Resolved = thread("stopped", "web", {
  review: "resolved",
  runtimeId: "builtin:pi",
});

export const TwoCalls = {
  name: "Two calls before a reply",
  ...thread("stopped", "web", { repeated: true }),
};

export const Refused = thread("stopped", "web", { review: "refused" });

export const Expired = thread("stopped", "web", { review: "expired" });

export const Unknown = {
  name: "Unknown outcome without a reply",
  ...thread("outcome_unknown"),
};

export const Disconnected = thread("awaiting_permission", "web", {
  review: "pending",
  disconnected: true,
});
