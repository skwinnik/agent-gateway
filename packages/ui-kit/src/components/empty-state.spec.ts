// @vitest-environment happy-dom
import { createElement as h } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { Button, EmptyState } from "@agent-gateway/ui-kit";

afterEach(cleanup);

test("an empty view keeps its heading, description and feature action", () => {
  const start = vi.fn();
  render(
    h(
      EmptyState,
      { title: "No items", action: h(Button, { onClick: start }, "Create") },
      "Create your first item.",
    ),
  );
  expect(screen.getByRole("heading", { name: "No items" })).toBeTruthy();
  expect(screen.getByText("Create your first item.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Create" }));
  expect(start).toHaveBeenCalledOnce();
});
