// @vitest-environment happy-dom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, test, expect, vi } from "vite-plus/test";
import { ServerDialog } from "./mcp-dialog";
import { client } from "../client";
import { mcpFixture } from "../catalog/mcp";
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
test("keeps Add header after the rows and preserves the masked header at the limit", async () => {
  const { server } = mcpFixture();
  const save = vi.spyOn(client, "editMcpServer").mockResolvedValue(server);
  render(
    createElement(ServerDialog, {
      action: { kind: "Edit server", server },
      blocked: false,
      close: vi.fn(),
      reload: vi.fn(),
    }),
  );
  const add = screen.getByRole<HTMLButtonElement>("button", { name: "Add header" });
  const buttons = () => screen.getAllByRole("button", { name: /^(Remove header \d+|Add header)$/ });
  expect(buttons()).toEqual([screen.getByLabelText("Remove header 1"), add]);
  for (let i = 1; i < 16; i++) fireEvent.click(add);
  expect(add.disabled).toBe(true);
  expect(buttons().at(-1)).toBe(add);
  for (let i = 16; i > 1; i--) fireEvent.click(screen.getByLabelText("Remove header " + i));
  expect(buttons()).toEqual([screen.getByLabelText("Remove header 1"), add]);
  expect(add.disabled).toBe(false);
  expect(screen.getByLabelText<HTMLInputElement>("Header value 1").value).toBe("");
  fireEvent.click(screen.getByText("Save"));
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith(
      server.serverId,
      expect.objectContaining({ headers: undefined }),
    ),
  );
});

test.each([true, false])(
  "retains or replaces saved values without reading secrets (keep %s)",
  async (keep) => {
    const { server } = mcpFixture(),
      save = vi.spyOn(client, "editMcpServer").mockResolvedValue(server);
    render(
      createElement(ServerDialog, {
        action: { kind: "Edit server", server },
        blocked: false,
        close: vi.fn(),
        reload: vi.fn(),
      }),
    );
    let token = screen.getByLabelText("Bearer token", { selector: "input" }) as HTMLInputElement;
    let header = screen.getByLabelText("Header value 1") as HTMLInputElement;
    expect(token.value + header.value).toBe("");
    if (!keep) {
      fireEvent.change(token, { target: { value: "previous-draft" } });
      fireEvent.change(header, { target: { value: "previous-header" } });
      fireEvent.change(screen.getByLabelText("Server URL"), {
        target: { value: server.url + "/other" },
      });
      expect(screen.getByText(/Changing the URL/)).toBeTruthy();
      token = screen.getByLabelText("Bearer token", { selector: "input" }) as HTMLInputElement;
      header = screen.getByLabelText("Header value 1") as HTMLInputElement;
      expect(token.value + header.value).toBe("");
      expect(token.required && header.required).toBe(true);
      fireEvent.change(token, { target: { value: "new-token" } });
      fireEvent.change(header, { target: { value: "new-team" } });
    }
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(server.serverId, {
        name: server.name,
        url: server.url + (keep ? "" : "/other"),
        revision: server.revision,
        auth: "bearer",
        ...(!keep && { token: "new-token" }),
        headers: keep ? undefined : [{ name: "X-Team", value: "new-team" }],
      }),
    );
  },
);
