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

export const Refused = thread("stopped", "web", { review: "refused" });

export const Expired = thread("stopped", "web", { review: "expired" });

export const Disconnected = thread("awaiting_permission", "web", {
  review: "pending",
  disconnected: true,
});
