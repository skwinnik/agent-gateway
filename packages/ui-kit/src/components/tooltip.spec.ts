// @vitest-environment happy-dom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test } from "vite-plus/test";
import { Badge, Tooltip } from "@agent-gateway/ui-kit";

afterEach(cleanup);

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
