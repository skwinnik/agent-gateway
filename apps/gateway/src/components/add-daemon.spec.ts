// @vitest-environment happy-dom
import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { AddDaemon } from "./add-daemon";
import { client, DaemonNotFound } from "../client";
import type { Created, Daemon } from "../contract";

const name = "Build Mac";
const daemonId = crypto.randomUUID();
const run: Created = {
  daemonId,
  name,
  state: "pending",
  command: "npx -y example run --token '<token>'",
  expiresAt: new Date(Date.now() + 900_000).toISOString(),
};

const pending: Daemon = { daemonId, name, state: "pending", os: null, version: null };
beforeEach(() => {
  vi.spyOn(client, "worktreeGateway").mockResolvedValue(false);
  vi.spyOn(client, "detail").mockResolvedValue(pending);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});

async function open() {
  const refresh = vi.fn();
  const dialog = (daemons: Daemon[]) =>
    createElement(AddDaemon, { daemons, live: true, refresh, onCreated: vi.fn() });
  const view = render(dialog([]));
  await act(async () => {
    fireEvent.click(screen.getByText("Add daemon"));
  });
  fireEvent.change(screen.getByLabelText("Daemon name"), { target: { value: name } });
  return { refresh, snapshot: (records: Daemon[]) => view.rerender(dialog(records)) };
}

test("validates before sending, copies the exact command and clears it on registration by ID", async () => {
  const post = vi.spyOn(client, "create").mockResolvedValue(run);
  const copy = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
  const { snapshot } = await open();
  fireEvent.change(screen.getByLabelText("Daemon name"), { target: { value: "  " } });
  fireEvent.click(screen.getByText("Create daemon"));
  expect(screen.getByRole("alert")).toBeTruthy();
  expect(post).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("Daemon name"), { target: { value: name } });
  const form = screen.getByText("Create daemon").closest("form")!;
  await act(async () => {
    fireEvent.submit(form);
    fireEvent.submit(form);
  });
  expect(post).toHaveBeenCalledExactlyOnceWith({ name, mode: "run" });
  fireEvent.click(screen.getByText("Copy"));
  expect(await screen.findByText("Copied")).toBeTruthy();
  expect(copy).toHaveBeenCalledExactlyOnceWith(run.command);
  const record: Daemon = {
    name,
    daemonId: crypto.randomUUID(),
    state: "online",
    os: "linux",
    version: "0.1.0",
  };
  snapshot([record]);
  expect(screen.getByText("Waiting for host")).toBeTruthy();
  expect(screen.queryByText(daemonId)).toBeNull();
  snapshot([{ ...record, daemonId }]);
  expect(screen.getByText("Daemon registered")).toBeTruthy();
  expect(screen.queryByDisplayValue(run.command)).toBeNull();
});

test("retrying launch modes only reloads options and keeps the entered name", async () => {
  vi.mocked(client.worktreeGateway).mockRejectedValueOnce(Error());
  const post = vi.spyOn(client, "create");
  await open();
  const panel = await screen.findByRole("alert");
  expect(panel.textContent).toContain("Could not load launch modes.");
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await screen.findByRole("radio", { name: /Run in foreground/ });
  expect(screen.getByDisplayValue(name)).toBeTruthy();
  expect(post).not.toHaveBeenCalled();
});

test("setup supports manual selection and dismissal with no saved command", async () => {
  const command = run.command.replace("run", "setup");
  const post = vi.spyOn(client, "create").mockResolvedValue({ ...run, command });
  vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(Error());
  await open();
  fireEvent.click(screen.getByRole("radio", { name: /Install as a service/ }));
  fireEvent.click(screen.getByText("Create daemon"));
  fireEvent.click(await screen.findByText("Copy"));
  expect(await screen.findByText(/Copy it manually/)).toBeTruthy();
  const field = screen.getByDisplayValue(command) as HTMLTextAreaElement;
  expect(field.readOnly).toBe(true);
  expect([field.selectionStart, field.selectionEnd]).toEqual([0, command.length]);
  expect(post).toHaveBeenCalledExactlyOnceWith({ name, mode: "setup" });
  fireEvent.click(screen.getByText("Close"));
  expect(screen.queryByDisplayValue(command)).toBeNull();
  expect(localStorage.length + sessionStorage.length).toBe(0);
  fireEvent.click(screen.getByText("Add daemon"));
  expect(screen.queryByText("Copy")).toBeNull();
});

test("expired commands are discarded and replaced by CLI guidance", async () => {
  vi.useFakeTimers();
  vi.spyOn(client, "create").mockResolvedValue({
    ...run,
    expiresAt: new Date(Date.now() + 1000).toISOString(),
  });
  const { snapshot } = await open();
  await act(async () => {
    fireEvent.click(screen.getByText("Create daemon"));
  });
  snapshot([pending]);
  expect(screen.getByText("Copy")).toBeTruthy();
  act(() => {
    vi.advanceTimersByTime(1000);
  });
  expect(screen.queryByText("Copy")).toBeNull();
  expect(screen.queryByDisplayValue(run.command)).toBeNull();
  expect(screen.getByText("gateway reconnect " + daemonId + " run")).toBeTruthy();
  snapshot([]);
  expect(screen.getByText("Daemon deleted")).toBeTruthy();
  expect(screen.queryByText(/gateway reconnect/)).toBeNull();
});

test("an uncertain POST refreshes records without automatic resubmission", async () => {
  const post = vi.spyOn(client, "create").mockRejectedValue(Error("connection lost"));
  const { refresh } = await open();
  fireEvent.click(screen.getByText("Create daemon"));
  expect(await screen.findByText("Creation could not be confirmed")).toBeTruthy();
  expect(screen.getByRole("link", { name: "daemon records" }).getAttribute("href")).toBe(
    "/api/v1/daemons",
  );
  expect(screen.getByText("gateway reconnect <id> run")).toBeTruthy();
  expect(refresh).toHaveBeenCalledOnce();
  expect(post).toHaveBeenCalledOnce();
});

test("a delayed snapshot keeps the command until deletion is observed by ID", async () => {
  vi.spyOn(client, "create").mockResolvedValue(run);
  const { snapshot } = await open();
  fireEvent.click(screen.getByText("Create daemon"));
  await screen.findByText("Waiting for host");
  expect(client.detail).toHaveBeenCalledWith(daemonId);
  expect(screen.getByDisplayValue(run.command)).toBeTruthy();
  snapshot([pending]);
  expect(screen.getByText("Copy")).toBeTruthy();
  snapshot([{ ...pending, daemonId: crypto.randomUUID() }]);
  expect(screen.getByText("Daemon deleted")).toBeTruthy();
  expect(screen.queryByDisplayValue(run.command)).toBeNull();
  expect(screen.queryByText("Copy")).toBeNull();
  expect(screen.queryByText(/gateway reconnect/)).toBeNull();
});

test("a missing record is confirmed even when both creation and deletion events were missed", async () => {
  vi.spyOn(client, "create").mockResolvedValue(run);
  vi.mocked(client.detail).mockRejectedValue(new DaemonNotFound());
  await open();
  fireEvent.click(screen.getByText("Create daemon"));
  expect(await screen.findByText("Daemon deleted")).toBeTruthy();
  expect(screen.queryByDisplayValue(run.command)).toBeNull();
});
test("worktree onboarding offers only foreground and names the local recovery command", async () => {
  vi.mocked(client.worktreeGateway).mockResolvedValue(true);
  vi.spyOn(client, "create").mockRejectedValue(Error());
  await open();
  expect(screen.queryByText("Install as a service")).toBeNull();
  expect(screen.getByText("Run in foreground")).toBeTruthy();
  fireEvent.click(screen.getByText("Create daemon"));
  expect(await screen.findByText("pnpm dev:gateway reconnect <id> run")).toBeTruthy();
});

test("a worktree command is discarded on expiry and replacement targets the same ID", async () => {
  vi.useFakeTimers();
  vi.mocked(client.worktreeGateway).mockResolvedValue(true);
  vi.spyOn(client, "create").mockResolvedValue({
    ...run,
    command: "pnpm dev:daemon --token '<token>'",
    expiresAt: new Date(Date.now() + 1000).toISOString(),
  });
  const { snapshot } = await open();
  await act(async () => {
    fireEvent.click(screen.getByText("Create daemon"));
  });
  snapshot([pending]);
  act(() => {
    vi.advanceTimersByTime(1000);
  });
  expect(screen.getByText("pnpm dev:gateway reconnect " + daemonId + " run")).toBeTruthy();
  expect(screen.queryByText("Copy")).toBeNull();
});
