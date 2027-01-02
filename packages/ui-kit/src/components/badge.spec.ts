// @vitest-environment happy-dom
import { createElement as h } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vite-plus/test";
import { Badge, Button } from "@agent-gateway/ui-kit";

afterEach(cleanup);

test("a standalone status frames a wrapping label without introducing a control", () => {
  const name = "Build".repeat(40);
  render(h(Badge, { variant: "dot", tone: "success" }, name));
  const status = screen.getByText(name);
  expect([...status.classList]).toEqual(
    expect.arrayContaining(["badge-frame", "wrap-anywhere", "before:bg-emerald-500"]),
  );
  expect(status.tabIndex).toBe(-1);
  expect(screen.queryByRole("button")).toBeNull();
});

test("an outlined action owns the only frame and focus target", () => {
  render(
    h(
      Button,
      { variant: "outline", disabled: true },
      h(Badge, { variant: "inline", tone: "danger" }, "Error"),
    ),
  );
  const button = screen.getByRole("button", { name: "Error" });
  expect(button.hasAttribute("disabled")).toBe(true);
  expect(button.classList.contains("border")).toBe(true);
  const marker = screen.getByText("Error");
  expect(marker.classList.contains("badge-frame")).toBe(false);
  expect(marker.classList.contains("before:bg-red-500")).toBe(true);
  expect(button.querySelector("button, [tabindex]")).toBeNull();
});

test("an inline table status keeps its marker without a frame or inset", () => {
  render(h(Badge, { variant: "inline", tone: "warning" }, "Pending"));
  const status = screen.getByText("Pending");
  expect(status.classList.contains("before:bg-amber-500")).toBe(true);
  expect(status.className).not.toMatch(/\b(badge-frame|border|px-|py-)/);
  expect(status.tabIndex).toBe(-1);
});

test("the default pill keeps its ring", () => {
  render(h(Badge, null, "Pending"));
  expect([...screen.getByText("Pending").classList]).toEqual(
    expect.arrayContaining(["rounded-full", "ring-1"]),
  );
});
