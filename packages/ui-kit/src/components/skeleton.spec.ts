// @vitest-environment happy-dom
import { createElement as h } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vite-plus/test";
import { FieldSkeleton } from "@agent-gateway/ui-kit";

afterEach(cleanup);

test("only the field's loading announcement is exposed", () => {
  render(h(FieldSkeleton, { label: "items" }));
  const status = screen.getByRole("status");
  expect(status.textContent).toBe("Loading items…");
  expect(status.querySelector('[data-slot="skeleton"]')?.getAttribute("aria-hidden")).toBe("true");
});
