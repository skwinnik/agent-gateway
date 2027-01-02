import { thread } from "../catalog/thread";

export default { title: "Pages/Chats/Runtime debug" };

export const BuiltIn = {
  name: "Built-in",
  ...thread("stopped", "web", { runtimeId: "builtin:pi", debug: "pi" }),
};

export const External = thread("awaiting_permission", "web", { debug: "external" });

export const Telegram = thread("awaiting_permission", "telegram", { debug: "telegram" });

export const Override = {
  name: "Instruction override",
  ...thread("stopped", "web", {
    runtimeId: "builtin:pi",
    debug: "override",
  }),
};

export const Closed = thread("stopped", "web", { runtimeId: "builtin:pi" });

export const Menu = {
  name: "Chat actions menu",
  ...thread("stopped", "web", { runtimeId: "builtin:pi", debug: "menu" }),
};

export const Partial = {
  name: "Partial output",
  ...thread("running", "web", { runtimeId: "builtin:pi", debug: "partial" }),
};

export const Reconnected = thread("running", "web", {
  runtimeId: "builtin:pi",
  debug: "reconnected",
});

export const Waiting = thread("stopped", "web", { runtimeId: "builtin:pi", debug: "waiting" });

export const Interrupted = thread("running", "web", {
  runtimeId: "builtin:pi",
  debug: "interrupted",
});

export const Unavailable = thread("stopped", "web", { debug: "unavailable" });
