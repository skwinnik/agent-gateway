// @vitest-environment happy-dom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { DataTable } from "./data-table";

afterEach(cleanup);

test("daemon status and search filters compose and preserve the query", () => {
  const host = { daemonId: crypto.randomUUID(), name: "Studio", os: null, version: null };
  const remote = { ...host, name: "Remote", daemonId: crypto.randomUUID() };
  render(
    createElement(DataTable, {
      daemons: [
        { ...host, state: "online" },
        { ...remote, state: "offline" },
      ],
      live: true,
      open: vi.fn(),
      refresh: vi.fn(),
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: "online" }));
  expect(screen.getByText("Studio")).toBeTruthy();
  expect(screen.queryByText("Remote")).toBeNull();
  fireEvent.change(screen.getByRole("searchbox", { name: "Search daemons" }), {
    target: { value: remote.daemonId },
  });
  expect(screen.getByText("No matching daemons")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "all" }));
  expect(screen.getByText("Remote")).toBeTruthy();
  expect(screen.queryByText("Studio")).toBeNull();
});
