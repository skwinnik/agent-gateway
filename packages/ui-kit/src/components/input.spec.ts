// @vitest-environment happy-dom
import { createElement as h } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vite-plus/test";
import { Input, SearchInput, Textarea } from "@agent-gateway/ui-kit";

afterEach(cleanup);

test("fields keep focus and their associated validation message", () => {
  const invalid = { "aria-invalid": true, "aria-describedby": "error" };
  render(
    h(
      "div",
      null,
      h(Input, { ...invalid, "aria-label": "Name" }),
      h(SearchInput, { ...invalid, label: "Search" }),
      h(Textarea, { ...invalid, "aria-label": "Notes" }),
      h("span", { id: "error" }, "Required"),
    ),
  );
  for (const field of ["Name", "Search", "Notes"]) {
    const input = screen.getByLabelText(field);
    input.focus();
    expect(document.activeElement).toBe(input);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBe("error");
  }
});
