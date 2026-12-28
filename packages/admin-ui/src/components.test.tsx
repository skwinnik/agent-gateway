// @vitest-environment jsdom
import { expect, test } from "vite-plus/test";
import { render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { LocalPage } from "./components.tsx";

test("the standalone disclosure works through the keyboard", async () => {
  const user = userEvent.setup();
  render(<LocalPage icon="/gate.svg" />);
  expect(screen.getByRole("heading", { name: "Gateway Admin" }).textContent).toBe("Gateway Admin");
  await user.tab();
  expect(document.activeElement).toBe(screen.getByRole("link", { name: "Skip to content" }));
  await user.tab();
  await user.tab();
  await user.tab();
  expect(document.activeElement).toBe(screen.getByText("What is available today?"));
  await user.click(screen.getByText("What is available today?"));
  expect(
    screen.getByText("What is available today?").closest("details")?.hasAttribute("open"),
  ).toBe(true);
});
