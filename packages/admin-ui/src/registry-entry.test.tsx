// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vite-plus/test";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { ProtectedApp } from "./gateway-entry.tsx";

const id = "00000000-0000-4000-8000-000000000001";
const snapshot = {
  defaultTtlMinutes: 15,
  links: [],
  agents: [{ id, createdAt: 1, disabled: false, online: false }],
};
const reply = (value: unknown): Response =>
  new Response(JSON.stringify(value), { headers: { "content-type": "application/json" } });
afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute("data-registry");
  vi.unstubAllGlobals();
});

test("registry is absent without the exact server marker", async () => {
  const request = vi.fn<typeof fetch>(async () =>
    reply({ revision: "a".repeat(40), storageMode: "diskless" }),
  );
  vi.stubGlobal("fetch", request);
  render(<ProtectedApp />);
  await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole("heading", { name: "Agent registry" })).toBeNull();
});

test("keyboard controls show offline agents and clear the issued link on hide", async () => {
  document.documentElement.dataset.registry = "enabled";
  const request = vi.fn<typeof fetch>(async (input) => {
    if (input === "/api/admin/status")
      return reply({ revision: "a".repeat(40), storageMode: "configured" });
    if (input === "/api/admin/registry/links")
      return reply({
        id,
        expiresAt: 2,
        url: "https://agents.example.test/connect#" + "A".repeat(43),
      });
    return reply(snapshot);
  });
  vi.stubGlobal("fetch", request);
  render(<ProtectedApp />);
  await screen.findByRole("heading", { name: "Agent registry" });
  expect(screen.getByText("Offline")).toBeTruthy();
  const issue = screen.getByRole("button", { name: "Issue link" });
  issue.focus();
  await userEvent.setup().keyboard("{Enter}");
  await screen.findByRole("textbox", { name: "Enrollment link" });
  const secret = screen.getByRole("textbox", { name: "Enrollment link" });
  expect(secret.getAttribute("autocomplete")).toBe("off");
  expect(secret.getAttribute("spellcheck")).toBe("false");
  expect(screen.queryByRole("link", { name: "Enrollment link" })).toBeNull();
  window.dispatchEvent(new Event("pagehide"));
  await waitFor(() =>
    expect(screen.queryByRole("textbox", { name: "Enrollment link" })).toBeNull(),
  );
});

test("navigation clears an issued link and starts a fresh registry read", async () => {
  document.documentElement.dataset.registry = "enabled";
  let reads = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input) => {
      if (input === "/api/admin/status")
        return reply({ revision: "a".repeat(40), storageMode: "configured" });
      if (input === "/api/admin/registry") {
        reads++;
        return reply(snapshot);
      }
      return reply({
        id,
        expiresAt: 2,
        url: "https://agents.example.test/connect#" + "A".repeat(43),
      });
    }),
  );
  render(<ProtectedApp />);
  await screen.findByRole("heading", { name: "Agent registry" });
  await userEvent.setup().click(screen.getByRole("button", { name: "Issue link" }));
  await screen.findByRole("textbox", { name: "Enrollment link" });
  window.dispatchEvent(new Event("popstate"));
  await waitFor(() =>
    expect(screen.queryByRole("textbox", { name: "Enrollment link" })).toBeNull(),
  );
  await waitFor(() => expect(reads).toBeGreaterThanOrEqual(3));
  await userEvent.setup().click(screen.getByRole("button", { name: "Issue link" }));
  await screen.findByRole("textbox", { name: "Enrollment link" });
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  document.dispatchEvent(new Event("visibilitychange"));
  await waitFor(() =>
    expect(screen.queryByRole("textbox", { name: "Enrollment link" })).toBeNull(),
  );
  hidden.mockRestore();
});

test("failed and superseded registry work clears old values and secret", async () => {
  document.documentElement.dataset.registry = "enabled";
  let release: (response: Response) => void = () => undefined;
  const pending = new Promise<Response>((resolve) => {
    release = resolve;
  });
  let reads = 0;
  const request: typeof fetch = async (input) => {
    if (input === "/api/admin/status")
      return reply({ revision: "a".repeat(40), storageMode: "configured" });
    if (input === "/api/admin/registry") return ++reads <= 2 ? reply(snapshot) : pending;
    return reply({
      id,
      expiresAt: 2,
      url: "https://agents.example.test/connect#" + "A".repeat(43),
    });
  };
  vi.stubGlobal("fetch", request);
  render(<ProtectedApp />);
  await screen.findByRole("heading", { name: "Agent registry" });
  await userEvent.setup().click(screen.getByRole("button", { name: "Issue link" }));
  await screen.findByRole("textbox", { name: "Enrollment link" });
  await userEvent.setup().click(screen.getByRole("button", { name: "Refresh registry" }));
  expect(screen.queryByRole("textbox", { name: "Enrollment link" })).toBeNull();
  window.dispatchEvent(new Event("pagehide"));
  release(reply(snapshot));
  await Promise.resolve();
  expect(screen.queryByText("Offline")).toBeNull();
});

test("keyboard management updates defaults, revokes links, and toggles disabled agents", async () => {
  document.documentElement.dataset.registry = "enabled";
  let minutes = 15;
  let links = [{ id, createdAt: 1, expiresAt: 2 }];
  let disabled = false;
  const request: typeof fetch = async (input, init) => {
    if (input === "/api/admin/status")
      return reply({ revision: "a".repeat(40), storageMode: "configured" });
    if (input === "/api/admin/registry")
      return reply({
        defaultTtlMinutes: minutes,
        links,
        agents: [{ id, createdAt: 1, disabled, online: false }],
      });
    if (input === "/api/admin/registry/defaults") {
      minutes = 20;
      expect(init?.method).toBe("PUT");
      return reply({ defaultTtlMinutes: minutes });
    }
    if (input === "/api/admin/registry/links/revoke") {
      links = [];
      return reply({ revoked: true });
    }
    if (input === "/api/admin/registry/agents/disable") {
      disabled = !disabled;
      return reply({ id, disabled });
    }
    throw new Error("Unexpected request");
  };
  vi.stubGlobal("fetch", request);
  render(<ProtectedApp />);
  await screen.findByText("Current lifetime: 15 minutes");
  await userEvent
    .setup()
    .clear(screen.getByRole("spinbutton", { name: "Link lifetime in minutes (1–60)" }));
  await userEvent
    .setup()
    .type(screen.getByRole("spinbutton", { name: "Link lifetime in minutes (1–60)" }), "20");
  const save = screen.getByRole("button", { name: "Save lifetime" });
  save.focus();
  await userEvent.setup().keyboard("{Enter}");
  await screen.findByText("Current lifetime: 20 minutes");
  const revoke = screen.getByRole("button", { name: `Revoke link ${id}` });
  revoke.focus();
  await userEvent.setup().keyboard("{Enter}");
  await screen.findByText("No active links.");
  const disable = screen.getByRole("button", { name: `Disable agent ${id}` });
  disable.focus();
  await userEvent.setup().keyboard("{Enter}");
  await screen.findByText("Offline · Disabled");
  const enable = screen.getByRole("button", { name: `Re-enable agent ${id}` });
  enable.focus();
  await userEvent.setup().keyboard("{Enter}");
  await screen.findByText("Offline");
});

test("a superseded registry reply cannot replace the newer view", async () => {
  document.documentElement.dataset.registry = "enabled";
  let release: (response: Response) => void = () => undefined;
  const pending = new Promise<Response>((resolve) => {
    release = resolve;
  });
  let reads = 0;
  const request: typeof fetch = async (input) => {
    if (input === "/api/admin/status")
      return reply({ revision: "a".repeat(40), storageMode: "configured" });
    if (input === "/api/admin/registry")
      return ++reads === 1
        ? pending
        : reply({ ...snapshot, agents: [{ id, createdAt: 1, disabled: true, online: false }] });
    throw new Error("Unexpected request");
  };
  vi.stubGlobal("fetch", request);
  render(<ProtectedApp />);
  await waitFor(() => expect(reads).toBe(1));
  window.dispatchEvent(new Event("pagehide"));
  window.dispatchEvent(new Event("pageshow"));
  await screen.findByText("Offline · Disabled");
  release(reply(snapshot));
  await Promise.resolve();
  expect(screen.getByText("Offline · Disabled")).toBeTruthy();
});

test("registry denial clears old data and shows a neutral error", async () => {
  document.documentElement.dataset.registry = "enabled";
  let reads = 0;
  const request: typeof fetch = async (input) => {
    if (input === "/api/admin/status")
      return reply({ revision: "a".repeat(40), storageMode: "configured" });
    if (input === "/api/admin/registry")
      return ++reads === 1 ? reply(snapshot) : new Response("", { status: 403 });
    throw new Error("Unexpected request");
  };
  vi.stubGlobal("fetch", request);
  render(<ProtectedApp />);
  await screen.findByText("Offline");
  await userEvent.setup().click(screen.getByRole("button", { name: "Refresh registry" }));
  await screen.findByText("Registry unavailable. Refresh to try again.");
  expect(screen.queryByText("Offline")).toBeNull();
});
