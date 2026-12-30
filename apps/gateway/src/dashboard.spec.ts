// @vitest-environment happy-dom
import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { Dashboard } from "./dashboard";
import { client } from "./client";
import type { Daemon } from "./contract";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const pending: Daemon = {
  daemonId: crypto.randomUUID(),
  name: "Build Mac",
  state: "pending",
  os: null,
  version: null,
};
const online: Daemon = {
  ...pending,
  daemonId: crypto.randomUUID(),
  state: "online",
  os: "linux",
  version: "0.2.3",
};

test("renders loading, failure, empty, live, stale and restored snapshots by ID", () => {
  const close = vi.fn();
  const watch = vi.spyOn(client, "watch").mockReturnValue(close);
  const view = render(createElement(Dashboard));
  expect(screen.getByText(/Loading daemons/)).toBeTruthy();
  const [snapshot, fail] = watch.mock.calls[0];
  act(fail);
  expect(screen.getByRole("alert").textContent).toContain("Could not load");
  act(() => snapshot([]));
  expect(screen.getByText(/Add your first daemon/)).toBeTruthy();
  act(() => snapshot([pending, online]));
  expect(screen.getAllByText("Build Mac")).toHaveLength(2);
  const row = (id: string) => within(screen.getByText(id).closest("tr")!);
  expect(row(pending.daemonId).getByText("pending")).toBeTruthy();
  expect(row(online.daemonId).getByText("online")).toBeTruthy();
  expect(row(online.daemonId).getByText("linux")).toBeTruthy();
  expect(row(online.daemonId).getByText("0.2.3")).toBeTruthy();
  act(fail);
  expect(screen.getByRole("alert").textContent).toContain("stale");
  expect(row(online.daemonId).getByText("online")).toBeTruthy();
  act(() => snapshot([{ ...pending, daemonId: online.daemonId, state: "offline" }]));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByText(pending.daemonId)).toBeNull();
  expect(screen.queryByText("linux")).toBeNull();
  expect(row(online.daemonId).getByText("offline")).toBeTruthy();
  view.unmount();
  expect(close).toHaveBeenCalledOnce();
});

test("filtering and searching by ID operate on the latest snapshot", () => {
  const watch = vi.spyOn(client, "watch").mockReturnValue(vi.fn());
  render(createElement(Dashboard));
  act(() => watch.mock.calls[0][0]([pending, online]));
  fireEvent.click(screen.getByRole("button", { name: "pending" }));
  expect(screen.queryByText(online.daemonId)).toBeNull();
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: online.daemonId } });
  expect(screen.getByText("No matching daemons")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "all" }));
  expect(screen.getByText(online.daemonId)).toBeTruthy();
});

test("creating a daemon reveals the new row even when a filter was active", async () => {
  const watch = vi.spyOn(client, "watch").mockReturnValue(vi.fn());
  vi.spyOn(client, "create").mockResolvedValue({
    daemonId: pending.daemonId,
    name: pending.name,
    state: "pending",
    command: "example",
    expiresAt: new Date(Date.now() + 900_000).toISOString(),
  });
  render(createElement(Dashboard));
  const [snapshot] = watch.mock.calls[0];
  act(() => snapshot([online]));
  fireEvent.click(screen.getByRole("button", { name: "online" }));
  fireEvent.click(screen.getByText("Add daemon"));
  fireEvent.change(screen.getByLabelText("Daemon name"), { target: { value: pending.name } });
  fireEvent.click(screen.getByText("Create daemon"));
  await screen.findByText("Waiting for host");
  act(() => snapshot([online, pending]));
  fireEvent.click(screen.getByText("Close"));
  expect(screen.getByText(pending.daemonId)).toBeTruthy();
});
