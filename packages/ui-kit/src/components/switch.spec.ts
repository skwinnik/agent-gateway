// @vitest-environment happy-dom
import { createElement as h } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { userEvent } from "storybook/test";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { Switch } from "@agent-gateway/ui-kit";

afterEach(cleanup);

test("pointer and Space request changes but only the caller commits them", async () => {
  const request = vi.fn();
  const view = (checked: boolean, disabled = false) =>
    h(Switch, { label: "Notifications", checked, disabled, onCheckedChange: request });
  const { rerender } = render(view(false));
  const control = screen.getByRole("switch", { name: "Notifications", checked: false });
  await userEvent.click(control);
  expect(request.mock.calls).toEqual([[true]]);
  expect(control.getAttribute("data-state")).toBe("unchecked");
  rerender(view(false, true));
  await userEvent.click(control);
  await userEvent.keyboard(" ");
  expect(request).toHaveBeenCalledTimes(1);
  // Cancel the review and request it again with the keyboard.
  rerender(view(false));
  control.focus();
  await userEvent.keyboard(" ");
  expect(request.mock.calls).toEqual([[true], [true]]);
  expect(control.getAttribute("aria-checked")).toBe("false");
  rerender(view(true));
  expect(screen.getByRole("switch", { name: "Notifications", checked: true })).toBe(control);
  expect(control.getAttribute("data-state")).toBe("checked");
  await userEvent.click(control);
  expect(request).toHaveBeenLastCalledWith(false);
  expect(control.getAttribute("aria-checked")).toBe("true");
});
