// @vitest-environment happy-dom
import { createElement as h } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { SegmentedControl } from "@agent-gateway/ui-kit";

afterEach(cleanup);

test("switches sources only on a new selection and does not submit", () => {
  const change = vi.fn();
  const submit = vi.fn();
  render(
    h(
      "form",
      { onSubmit: submit },
      h(SegmentedControl, {
        label: "Source",
        options: ["Local", "Registry"],
        value: "Local",
        onChange: change,
      }),
    ),
  );
  expect(screen.getByRole("group", { name: "Source" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Local", pressed: true }));
  fireEvent.click(screen.getByRole("button", { name: "Registry", pressed: false }));
  expect(change).toHaveBeenCalledExactlyOnceWith("Registry");
  expect(submit).not.toHaveBeenCalled();
});

test("underlined filters move focus and selection with the keyboard", () => {
  const change = vi.fn();
  render(
    h(SegmentedControl, {
      label: "Status",
      options: ["All", "Offline", "Online"],
      value: "All",
      variant: "underline",
      onChange: change,
    }),
  );
  const current = screen.getByRole("button", { pressed: true });
  current.focus();
  fireEvent.keyDown(current, { key: "ArrowLeft" });
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Online" }));
  expect(change).toHaveBeenCalledExactlyOnceWith("Online");
});
