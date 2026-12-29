export const summary = {
  resource: "ahp-session:/one",
  provider: "fixture",
  title: "Local",
  status: 1,
  createdAt: "2026-01-01T00:00:00Z",
  modifiedAt: "2026-01-01T00:00:00Z",
};
export const chat = {
  resource: "ahp-chat:/one",
  title: "Work",
  status: 1,
  modifiedAt: summary.modifiedAt,
  turns: [],
};
export const session = {
  provider: "fixture",
  title: "Local",
  status: 1,
  lifecycle: "ready",
  activeClients: [],
  chats: [chat],
};
