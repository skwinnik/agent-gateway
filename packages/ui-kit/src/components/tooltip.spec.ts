// @vitest-environment happy-dom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "storybook/test";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { Badge, Button, Tooltip } from "@agent-gateway/ui-kit";

afterEach(cleanup);

test("one action trigger supports hover, focus and touch inspection without activation", async () => {
  const check = vi.fn();
  render(
    createElement(Tooltip, {
      asChild: true,
      content: "Run again",
      children: createElement(Button, { onClick: check }, "Ready"),
    }),
  );
  const button = screen.getByRole("button", { name: "Ready" });
  expect(document.querySelectorAll("button, [tabindex]")).toHaveLength(1);
  fireEvent.pointerMove(button, { pointerType: "mouse" });
  expect((await screen.findByRole("tooltip")).textContent).toBe("Run again");
  fireEvent.keyDown(button, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  await userEvent.tab();
  expect(document.activeElement).toBe(button);
  expect(button.getAttribute("aria-describedby")).toBe((await screen.findByRole("tooltip")).id);
  fireEvent.keyDown(button, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  const touch = { pointerType: "touch" };
  fireEvent.pointerDown(button, touch);
  await screen.findByRole("tooltip");
  fireEvent.pointerUp(button, touch);
  fireEvent.click(button);
  expect(screen.getByRole("tooltip")).toBeTruthy();
  expect(check).not.toHaveBeenCalled();
  fireEvent.pointerDown(button, touch);
  fireEvent.pointerUp(button, touch);
  fireEvent.click(button);
  expect(check).toHaveBeenCalledTimes(1);
  await userEvent.keyboard("{Enter}");
  expect(check).toHaveBeenCalledTimes(2);
});

test("a hint opens on focus or tap and dismisses on Escape or blur", async () => {
  render(
    createElement(Tooltip, {
      content: "Check failed",
      children: createElement(Badge, null, "Error"),
    }),
  );
  const trigger = screen.getByRole("button", { name: "Error" });
  expect(screen.queryByRole("tooltip")).toBeNull();
  fireEvent.focus(trigger);
  const hint = await screen.findByRole("tooltip");
  expect(hint.textContent).toBe("Check failed");
  expect(trigger.getAttribute("aria-describedby")).toBe(hint.id);
  fireEvent.keyDown(trigger, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  fireEvent.click(trigger);
  expect(await screen.findByRole("tooltip")).toBeTruthy();
  fireEvent.blur(trigger);
  await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
});
