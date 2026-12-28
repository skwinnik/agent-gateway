// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vite-plus/test";
import { cleanup, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { ChannelPanel } from "./channel-panel.tsx";
import { initialChannels, type ChannelView } from "./channel-lifecycle.ts";
const agent = "11111111-1111-4111-8111-111111111111";
afterEach(cleanup);
test("chat ID input pattern compiles in HTML v mode and matches the allowed grammar", () => {
  render(<ChannelPanel view={{ ...initialChannels, channels: [], selected: "alpha" }} />);
  const input = screen.getByLabelText("New chat ID");
  const pattern = input.getAttribute("pattern");
  expect(pattern).not.toBeNull();
  const htmlPattern = new RegExp(`^(?:${pattern})$`, "v");
  for (const id of ["a", "chat-1", "A.b_c:d-9"]) expect(htmlPattern.test(id)).toBe(true);
  for (const id of ["", "-bad!", "bad space", "bad/slash", "é"]) {
    expect(htmlPattern.test(id)).toBe(false);
  }
});

test("draft IDs clear after access loss and a chat draft stays in its channel", async () => {
  const user = userEvent.setup();
  const base: ChannelView = {
    ...initialChannels,
    channels: [
      { id: "alpha", enabled: true, hasCredential: false },
      { id: "beta", enabled: true, hasCredential: false },
    ],
    selected: "alpha",
  };
  const { rerender } = render(<ChannelPanel view={base} />);
  await user.type(screen.getByLabelText("Channel ID"), "fresh-1");
  await user.type(screen.getByLabelText("New chat ID"), "chat-1");
  rerender(<ChannelPanel view={{ ...base, selected: "beta" }} />);
  expect(screen.getByLabelText<HTMLInputElement>("New chat ID").value).toBe("");
  await user.type(screen.getByLabelText("Channel ID"), "next-2");
  await user.type(screen.getByLabelText("New chat ID"), "beta-2");
  rerender(<ChannelPanel view={{ ...base, selected: null }} />);
  rerender(<ChannelPanel view={{ ...base, selected: "beta" }} />);
  expect(screen.getByLabelText<HTMLInputElement>("New chat ID").value).toBe("");
  await user.type(screen.getByLabelText("New chat ID"), "later-3");
  rerender(<ChannelPanel view={{ ...base, channels: null, selected: "beta" }} />);
  rerender(<ChannelPanel view={base} />);
  expect(screen.getByLabelText<HTMLInputElement>("Channel ID").value).toBe("");
  expect(screen.getByLabelText<HTMLInputElement>("New chat ID").value).toBe("");
});
test("keyboard creates channel, selects chats, replaces grants and clears bearer", async () => {
  const create = vi.fn();
  const select = vi.fn();
  const grants = vi.fn();
  const state = vi.fn();
  const rotate = vi.fn();
  const addChat = vi.fn();
  const more = vi.fn();
  const clearCredential = vi.fn();
  const view: ChannelView = {
    ...initialChannels,
    channels: [{ id: "alpha", enabled: true, hasCredential: true }],
    selected: "alpha",
    chats: [{ id: "chat.1", agentIds: [] }],
    nextAfter: "chat.1",
    credential: { id: "alpha", bearer: "A".repeat(42) + "E" },
    create,
    select,
    grants,
    state,
    rotate,
    addChat,
    more,
    clearCredential,
  };
  const user = userEvent.setup();
  render(<ChannelPanel view={view} />);
  await user.type(screen.getByLabelText("Channel ID"), "beta-2");
  const createButton = screen.getByRole("button", { name: "Create enabled channel" });
  createButton.focus();
  await user.keyboard("{Enter}");
  expect(create).toHaveBeenCalledWith("beta-2", true);
  const viewButton = screen.getByRole("button", { name: "View chats for alpha" });
  viewButton.focus();
  await user.keyboard("{Enter}");
  expect(select).toHaveBeenCalledWith("alpha");
  const disable = screen.getByRole("button", { name: "Disable channel alpha" });
  disable.focus();
  await user.keyboard("{Enter}");
  expect(state).toHaveBeenCalledWith("alpha", false);
  const rotateButton = screen.getByRole("button", { name: "Rotate credential for alpha" });
  rotateButton.focus();
  await user.keyboard("{Enter}");
  expect(rotate).toHaveBeenCalledWith("alpha");
  await user.type(screen.getByLabelText("New chat ID"), "chat.2");
  const createChatButton = screen.getByRole("button", { name: "Create chat" });
  createChatButton.focus();
  await user.keyboard("{Enter}");
  expect(addChat).toHaveBeenCalledWith("alpha", "chat.2");
  await user.type(screen.getByLabelText("Agent UUID grants for chat.1 (one per line)"), agent);
  const save = screen.getByRole("button", { name: "Save grants for chat.1" });
  save.focus();
  await user.keyboard("{Enter}");
  expect(grants).toHaveBeenCalledWith("alpha", "chat.1", [agent]);
  const loadMore = screen.getByRole("button", { name: "Load more chats" });
  loadMore.focus();
  await user.keyboard("{Enter}");
  expect(more).toHaveBeenCalledTimes(1);
  const clear = screen.getByRole("button", { name: "Clear bearer" });
  clear.focus();
  await user.keyboard("{Enter}");
  expect(clearCredential).toHaveBeenCalledTimes(1);
});
