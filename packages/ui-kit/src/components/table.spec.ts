// @vitest-environment happy-dom
import { createElement as h } from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test } from "vite-plus/test";
import {
  Table,
  TableBody,
  TableHead,
  TableHeader,
  TableRow,
  TableCell,
  Badge,
} from "@agent-gateway/ui-kit";

afterEach(cleanup);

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
