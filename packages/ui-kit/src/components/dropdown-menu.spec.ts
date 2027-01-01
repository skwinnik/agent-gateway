// @vitest-environment happy-dom
import { createElement as h } from "react";
import { cleanup, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, expect, test } from "vite-plus/test";
import {
  Button,
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@agent-gateway/ui-kit";

afterEach(cleanup);

test("a portalled menu skips disabled actions and restores focus on Escape", async () => {
  const { container } = render(
    h(
      DropdownMenu,
      null,
      h(DropdownMenuTrigger, { asChild: true }, h(Button, null, "Actions")),
      h(
        DropdownMenuContent,
        null,
        h(DropdownMenuItem, null, "Edit"),
        h(DropdownMenuItem, { disabled: true }, "Remove"),
        h(DropdownMenuItem, null, "Details"),
      ),
    ),
  );
  const trigger = screen.getByRole("button");
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  const menu = await screen.findByRole("menu");
  expect(container.contains(menu)).toBe(false);
  const edit = screen.getByRole("menuitem", { name: "Edit" });
  edit.focus();
  fireEvent.keyDown(edit, { key: "ArrowDown" });
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Details" })),
  );
  fireEvent.keyDown(menu, { key: "Escape" });
  await waitFor(() => expect(document.activeElement).toBe(trigger));
});
