// @vitest-environment happy-dom
import { createElement as h } from "react";
import { createPortal } from "react-dom";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";
import {
  Button,
  Table,
  TableBody,
  TableHead,
  TableHeader,
  TableRow,
  TableCell,
  Badge,
} from "@agent-gateway/ui-kit";

afterEach(cleanup);

test("only unhandled passive clicks follow the designated primary action", () => {
  const open = vi.fn();
  const edit = vi.fn();
  const primary = { "data-row-primary": "", onClick: open };
  const view = (primaryAction: boolean) =>
    h(
      Table,
      null,
      h(
        TableBody,
        null,
        h(
          TableRow,
          { primaryAction },
          h(TableCell, null, h(Button, primary, h("span", null, "Open"))),
          h(TableCell, null, "Status"),
          h(
            TableCell,
            null,
            h(Button, { onClick: edit }, h("span", null, "Edit")),
            h(Button, { disabled: true }, "Locked"),
            h("a", { href: "#chats" }, "Chats"),
            h("span", { onClick: (event) => event.preventDefault() }, "Handled"),
            createPortal(h("div", { role: "dialog" }, "Confirm"), document.body),
          ),
        ),
      ),
    );
  const { rerender } = render(view(false));
  const status = screen.getByText("Status");
  fireEvent.click(status);
  expect(open).not.toHaveBeenCalled();
  rerender(view(true));
  const row = screen.getByRole("row");
  expect(row.hasAttribute("tabindex")).toBe(false);
  fireEvent.click(row);
  fireEvent.click(status);
  fireEvent.click(screen.getByText("Open"));
  expect(open).toHaveBeenCalledTimes(3);
  for (const text of ["Edit", "Locked", "Chats", "Handled", "Confirm"]) {
    fireEvent.click(screen.getByText(text));
  }
  expect(edit).toHaveBeenCalledTimes(1);
  for (const modifier of ["shiftKey", "ctrlKey", "metaKey", "altKey"]) {
    fireEvent.click(status, { [modifier]: true });
  }
  fireEvent.click(status, { button: 1 });
  document.getSelection()?.selectAllChildren(status);
  fireEvent.click(status);
  document.getSelection()?.removeAllRanges();
  expect(open).toHaveBeenCalledTimes(3);
});

test("a dot status keeps its readable label in the named table", () => {
  render(
    h(
      Table,
      { "aria-label": "Servers" },
      h(TableHeader, null, h(TableRow, null, h(TableHead, { scope: "col" }, "Status"))),
      h(
        TableBody,
        null,
        h(
          TableRow,
          null,
          h(TableCell, null, h(Badge, { variant: "dot", tone: "success" }, "Online")),
        ),
      ),
    ),
  );
  const table = within(screen.getByRole("table", { name: "Servers" }));
  expect(table.getByRole("columnheader", { name: "Status" }).getAttribute("scope")).toBe("col");
  expect(table.getByRole("cell", { name: "Online" }).textContent).toBe("Online");
});
