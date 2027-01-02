// @vitest-environment happy-dom
import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { Dashboard } from "./dashboard";
import { RuntimeError } from "@agent-gateway/protocol";
import { client, DaemonNotFound } from "./client";
import { agentFixtures, daemonFixtures } from "./catalog/fixtures";
import { mcpFixture } from "./catalog/mcp";

beforeEach(() => {
  vi.spyOn(client, "getBotManagement").mockResolvedValue({ accounts: [] });
});
afterEach(() => {
  cleanup();
  history.replaceState(null, "", "/");
  vi.restoreAllMocks();
});

test("Daemons is home and chat deep links survive a dashboard reload", () => {
  vi.spyOn(client, "listAgents").mockResolvedValue({ agents: [] });
  vi.spyOn(client, "listConversations").mockResolvedValue({ conversations: [] });
  vi.spyOn(client, "getConversation").mockRejectedValue(Error());
  vi.spyOn(client, "watch").mockReturnValue(vi.fn());
  const view = render(createElement(Dashboard));
  expect(screen.getByRole("heading", { name: "Daemons" })).toBeTruthy();
  expect(screen.getByRole("link", { name: "Agents" }).getAttribute("href")).toBe("#/agents");
  const id = crypto.randomUUID();
  act(() => {
    location.hash = "#/chats/" + id;
    window.dispatchEvent(new Event("hashchange"));
  });
  expect(navigation().getByRole("link", { name: "Chats" }).getAttribute("aria-current")).toBe(
    "page",
  );
  view.unmount();
  render(createElement(Dashboard));
  expect(navigation().getByRole("link", { name: "Chats" }).getAttribute("aria-current")).toBe(
    "page",
  );
  expect(location.hash).toBe("#/chats/" + id);
});

const { pending, online } = daemonFixtures();

test("renders loading, failure, empty, live, stale and restored snapshots by ID", () => {
  const close = vi.fn();
  const watch = vi.spyOn(client, "watch").mockReturnValue(close);
  const view = render(createElement(Dashboard));
  const loading = screen.getByText(/Loading daemons/).closest('[role="status"]')!;
  expect(loading.querySelector('[data-slot="skeleton"]')).toBeTruthy();
  const [snapshot, fail] = watch.mock.calls[0];
  act(fail);
  expect(document.body.contains(loading)).toBe(false);
  expect(screen.getByRole("alert").textContent).toContain("Could not load");
  act(() => snapshot([]));
  expect(screen.getByText(/Add your first daemon/)).toBeTruthy();
  expect(screen.getByRole("status").textContent).toBe("Online");
  act(() => snapshot([pending, online]));
  expect(screen.getAllByText("Build Mac")).toHaveLength(2);
  const table = screen.getByRole("table", { name: "Daemons" });
  expect(table.textContent).not.toContain(pending.daemonId);
  expect(table.textContent).not.toContain(online.daemonId);
  expect(daemonRow("pending").getByText("Build Mac")).toBeTruthy();
  expect(daemonRow("pending").getByText("pending").classList.contains("badge-frame")).toBe(false);
  expect(daemonRow("online").getByText("linux", { selector: "td" })).toBeTruthy();
  expect(daemonRow("online").getByText("0.2.3", { selector: "td" })).toBeTruthy();
  act(fail);
  expect(screen.getByRole("alert").textContent).toContain("stale");
  expect(daemonRow("online").getByText("Build Mac")).toBeTruthy();
  act(() => snapshot([{ ...pending, daemonId: online.daemonId, state: "offline" }]));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByRole("row", { name: /pending/ })).toBeNull();
  expect(screen.queryByText("linux")).toBeNull();
  expect(daemonRow("offline").getByText("Build Mac")).toBeTruthy();
  view.unmount();
  expect(close).toHaveBeenCalledOnce();
});

test("filtering and searching by ID operate on the latest snapshot", () => {
  const watch = vi.spyOn(client, "watch").mockReturnValue(vi.fn());
  render(createElement(Dashboard));
  act(() => watch.mock.calls[0][0]([pending, online]));
  fireEvent.click(screen.getByRole("button", { name: "pending" }));
  expect(screen.queryByRole("row", { name: /online/ })).toBeNull();
  fireEvent.change(screen.getByRole("searchbox"), {
    target: { value: online.daemonId.slice(-12) },
  });
  expect(screen.getByText("No matching daemons")).toBeTruthy();
  expect(
    within(screen.getByRole("navigation", { name: "Breadcrumb" })).getByText("2"),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "all" }));
  expect(daemonRow("online").getByText("Build Mac")).toBeTruthy();
});

test("creating a daemon reveals the new row even when a filter was active", async () => {
  const watch = vi.spyOn(client, "watch").mockReturnValue(vi.fn());
  vi.spyOn(client, "detail").mockResolvedValue(pending);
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
  vi.spyOn(client, "worktreeGateway").mockResolvedValue(false);
  await act(async () => {
    fireEvent.click(screen.getByText("Add daemon"));
  });
  fireEvent.change(screen.getByLabelText("Daemon name"), { target: { value: pending.name } });
  fireEvent.click(screen.getByText("Create daemon"));
  await screen.findByText("Waiting for host");
  act(() => snapshot([online, pending]));
  fireEvent.click(screen.getByText("Close"));
  expect(daemonRow("pending").getByText("Build Mac")).toBeTruthy();
  expect(daemonRow("pending").getByText("pending").classList.contains("badge-frame")).toBe(false);
});
const revision = "a".repeat(64);
const runtimes = { revision, runtimes: [{ runtimeId: "worker", command: "/bin/agent" }] };
function daemonRow(state: string) {
  return within(screen.getByRole("row", { name: new RegExp(state) }));
}
function openRuntime(state: string) {
  const row = daemonRow(state);
  fireEvent.click(row.getByRole("button", { name: "Build Mac" }));
}
function showRuntimes() {
  const watch = vi.spyOn(client, "watch").mockReturnValue(vi.fn());
  render(createElement(Dashboard));
  const snapshot = watch.mock.calls[0][0];
  act(() => snapshot([pending, online]));
  return snapshot;
}
test("switch between identically named hosts during loading, refresh on reconnect and disable unavailable hosts", async () => {
  const delayed = deferred<typeof runtimes>();
  const api = vi
    .spyOn(client, "runtimes")
    .mockReturnValueOnce(delayed.promise)
    .mockRejectedValueOnce(new RuntimeError("unsupported_daemon"))
    .mockResolvedValueOnce({ revision, runtimes: [] });
  const snapshot = showRuntimes();
  openRuntime("online");
  const loading = (await screen.findByText(/Loading runtimes/)).closest('[role="status"]')!;
  expect(loading.querySelector('[data-slot="skeleton"]')).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Daemon details", level: 1 })).toBeTruthy();
  expect(screen.queryByText(online.daemonId)).toBeNull();
  expect(screen.queryByText("online")).toBeNull();
  expect(screen.queryByText("Build Mac")).toBeNull();
  expect(screen.queryByRole("button", { name: "Daemons" })).toBeNull();
  expect(screen.queryByText(/Each runtime saves/)).toBeNull();
  expect(api).toHaveBeenCalledWith(online.daemonId, "runtimes.list", {});
  fireEvent.click(
    within(screen.getByRole("navigation", { name: "Breadcrumb" })).getByRole("link", {
      name: "Daemons",
    }),
  );
  openRuntime("pending");
  expect(document.body.contains(loading)).toBe(false);
  expect(screen.getByText(/Waiting for this host/)).toBeTruthy();
  await act(async () => delayed.resolve(runtimes));
  expect(screen.queryByText("worker")).toBeNull();
  act(() => snapshot([{ ...pending, state: "online" }]));
  await screen.findByText(/unsupported_daemon/);
  expect(screen.getByText("Add runtime").hasAttribute("disabled")).toBe(true);
  act(() => snapshot([{ ...pending, state: "offline" }]));
  expect(screen.getByText(/host is offline/)).toBeTruthy();
  act(() => snapshot([{ ...pending, state: "online" }]));
  await screen.findByText("No runtimes configured");
  expect(api).toHaveBeenLastCalledWith(pending.daemonId, "runtimes.list", {});
});
test("a passive cell selects the correct stale daemon and reconnect only reads its list", async () => {
  const api = vi.spyOn(client, "runtimes").mockResolvedValue(runtimes);
  const watch = vi.spyOn(client, "watch").mockReturnValue(vi.fn());
  render(createElement(Dashboard));
  const [snapshot, fail] = watch.mock.calls[0];
  act(() => snapshot([pending, online]));
  expect(screen.queryByRole("button", { name: "Runtimes" })).toBeNull();
  act(fail);
  fireEvent.click(daemonRow("online").getByText("linux", { selector: "td" }));
  expect(screen.queryByText("Build Mac")).toBeNull();
  expect(screen.getByText(/Waiting for live updates/)).toBeTruthy();
  for (const name of ["Refresh", "Add runtime"]) {
    expect(screen.getByRole("button", { name }).hasAttribute("disabled")).toBe(true);
  }
  expect(api).not.toHaveBeenCalled();
  act(() => snapshot([online, pending]));
  await screen.findByText("worker");
  expect(api).toHaveBeenCalledExactlyOnceWith(online.daemonId, "runtimes.list", {});
});

test("retrying a runtime list failure reloads only the list", async () => {
  const api = vi
    .spyOn(client, "runtimes")
    .mockRejectedValueOnce(new RuntimeError("daemon_unavailable"))
    .mockResolvedValue(runtimes);
  showRuntimes();
  openRuntime("online");
  const panel = within(await screen.findByRole("alert"));
  fireEvent.click(panel.getByRole("button", { name: "Retry" }));
  await screen.findByText("worker");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(api.mock.calls.map(([, method]) => method)).toEqual(["runtimes.list", "runtimes.list"]);
});
test("refresh and reopening show the daemon's last checks without launching any runtimes", async () => {
  const saved = {
    revision,
    runtimes: [
      { ...runtimes.runtimes[0], lastCheck: { status: "passed" as const } },
      {
        runtimeId: "second",
        command: "tool",
        lastCheck: { status: "failed" as const, code: "protocol_error" as const },
      },
      { runtimeId: "third", command: "other" },
    ],
  };
  const api = vi
    .spyOn(client, "runtimes")
    .mockResolvedValueOnce(saved)
    .mockResolvedValueOnce(saved)
    .mockResolvedValue(runtimes);
  showRuntimes();
  openRuntime("online");
  await screen.findByText("Ready");
  expect(screen.getByText("Error")).toBeTruthy();
  expect(screen.queryByText(/protocol_error/)).toBeNull();
  fireEvent.focus(screen.getByText("Error").closest("button")!);
  expect((await screen.findByRole("tooltip")).textContent).toContain(
    "Invalid ACP response. Check the adapter and its arguments. Error code protocol_error",
  );
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.getByText("Unknown")).toBeTruthy();
  fireEvent.click(screen.getByText("Refresh"));
  await screen.findByText("Ready");
  expect(screen.getByText("Error")).toBeTruthy();
  fireEvent.click(
    within(screen.getByRole("navigation", { name: "Breadcrumb" })).getByRole("link", {
      name: "Daemons",
    }),
  );
  openRuntime("online");
  await screen.findByText("Unknown");
  expect(screen.queryByText("Ready")).toBeNull();
  expect(api.mock.calls.map(([, method]) => method)).toEqual([
    "runtimes.list",
    "runtimes.list",
    "runtimes.list",
  ]);
});
test("check all keeps per-ID failures and clears old results after a revision change", async () => {
  const api = vi
    .spyOn(client, "runtimes")
    .mockResolvedValueOnce({
      revision,
      runtimes: [...runtimes.runtimes, { runtimeId: "second", command: "tool" }],
    })
    .mockRejectedValueOnce(new RuntimeError("auth_required"))
    .mockResolvedValueOnce({
      runtimeId: "second",
      revision,
      check: {
        protocolVersion: 1,
        name: "Example adapter",
        version: "2.0.0",
        capabilities: ["loadSession"],
      },
    })
    .mockResolvedValueOnce({
      runtimeId: "worker",
      revision: "b".repeat(64),
      check: { protocolVersion: 1, capabilities: [] },
    });
  showRuntimes();
  openRuntime("online");
  const checkAll = await screen.findByText("Check all");
  expect(
    within(screen.getByRole("heading", { name: "Configured runtimes 2" })).getByText("2"),
  ).toBeTruthy();
  const status = screen.getByRole("status", { name: "ACP v1 check for second" });
  expect(status.textContent).toBe("Unknown");
  expect(screen.queryByRole("button", { name: "Check" })).toBeNull();
  fireEvent.click(checkAll);
  await screen.findByText("Ready");
  expect(status.textContent).toBe("Ready");
  expect(screen.getByRole("status", { name: "ACP v1 check for worker" }).textContent).toBe("Error");
  expect(screen.queryByText(/Example adapter|loadSession|Checks run software/)).toBeNull();
  expect(screen.queryByText(/auth_required/)).toBeNull();
  fireEvent.focus(screen.getByRole("button", { name: "Check worker. Error" }));
  expect((await screen.findByRole("tooltip")).textContent).toContain("auth_required");
  fireEvent.click(screen.getByRole("button", { name: "Check worker. Error" }));
  await screen.findByText(/stale_revision/);
  expect(screen.queryByText("Ready")).toBeNull();
  expect(api).toHaveBeenCalledTimes(4);
});
test.each(["Ready", "Error", "Unknown"])(
  "inspect %s and start exactly one check",
  async (status) => {
    const reply = deferred<{
      runtimeId: string;
      revision: string;
      check: { protocolVersion: 1; capabilities: [] };
    }>();
    const lastCheck =
      status === "Ready"
        ? { status: "passed" as const }
        : status === "Error"
          ? { status: "failed" as const, code: "protocol_error" as const }
          : undefined;
    const api = vi
      .spyOn(client, "runtimes")
      .mockResolvedValueOnce({
        revision,
        runtimes: [
          { ...runtimes.runtimes[0], lastCheck },
          { runtimeId: "other", command: "tool" },
        ],
      })
      .mockReturnValueOnce(reply.promise);
    showRuntimes();
    openRuntime("online");
    const button = await screen.findByRole("button", { name: "Check worker. " + status });
    fireEvent.focus(button);
    expect((await screen.findByRole("tooltip")).textContent).toContain(
      status === "Ready"
        ? "ACP v1 compatibility"
        : status === "Error"
          ? "Invalid ACP response. Check the adapter and its arguments. Error code protocol_error"
          : "No current check result",
    );
    expect(api).toHaveBeenCalledTimes(1);
    fireEvent.click(button);
    fireEvent.click(button);
    expect(api).toHaveBeenLastCalledWith(online.daemonId, "runtimes.check", {
      runtimeId: "worker",
    });
    for (const name of [
      "Check worker. Checking",
      "Check other. Unknown",
      "Refresh",
      "Check all",
      "Edit runtime worker",
      "Remove runtime worker",
    ]) {
      expect(screen.getByRole("button", { name }).hasAttribute("disabled")).toBe(true);
    }
    await act(async () =>
      reply.resolve({
        runtimeId: "worker",
        revision,
        check: { protocolVersion: 1, capabilities: [] },
      }),
    );
    expect(screen.getByRole("button", { name: "Check worker. Ready" })).toBe(button);
    expect(screen.getByRole("button", { name: "Check other. Unknown" })).toBeTruthy();
    expect(api).toHaveBeenCalledTimes(2);
  },
);

test("cancel runtime icon actions without writing or checking", async () => {
  const api = vi
    .spyOn(client, "runtimes")
    .mockResolvedValueOnce(runtimes)
    .mockResolvedValueOnce({ candidates: [], hints: [] });
  showRuntimes();
  openRuntime("online");
  for (const action of ["Edit", "Remove"]) {
    const trigger = await screen.findByRole("button", { name: action + " runtime worker" });
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByRole("heading").textContent).toContain(action);
    fireEvent.click(await dialog.findByText("Cancel"));
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  }
  expect(api.mock.calls.map(([, method]) => method)).toEqual([
    "runtimes.list",
    "runtimes.discover",
  ]);
});

test("a lost removal reply requires refresh without replay", async () => {
  const api = vi
    .spyOn(client, "runtimes")
    .mockResolvedValueOnce(runtimes)
    .mockRejectedValueOnce(new RuntimeError("outcome_unknown"))
    .mockResolvedValue({ revision, runtimes: [] });
  showRuntimes();
  openRuntime("online");
  fireEvent.click(await screen.findByRole("button", { name: "Remove runtime worker" }));
  fireEvent.click(screen.getByText("Remove runtime"));
  await screen.findByText(/outcome_unknown/);
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  expect(api).toHaveBeenLastCalledWith(online.daemonId, "runtimes.remove", {
    runtimeId: "worker",
    revision,
  });
  fireEvent.click(screen.getByText("Refresh"));
  await screen.findByText("No runtimes configured");
  expect(api).toHaveBeenCalledTimes(3);
});
test("review puts missing, invalid and duplicate ID errors under the Runtime ID field", async () => {
  vi.spyOn(client, "runtimes")
    .mockResolvedValueOnce(runtimes)
    .mockResolvedValueOnce({
      candidates: [
        { id: "opencode", command: "/bin/opencode", args: ["acp"], fingerprint: revision },
      ],
      hints: [],
    });
  showRuntimes();
  openRuntime("online");
  await screen.findByText("worker");
  fireEvent.click(screen.getByText("Add runtime"));
  expect(
    screen.getByText(/Loading choices/).parentElement?.querySelector('[data-slot="skeleton"]'),
  ).toBeTruthy();
  fireEvent.click(await screen.findByRole("radio"));
  expect(screen.queryByText(/Loading choices/)).toBeNull();
  const field = screen.getByLabelText("Runtime ID");
  expect(screen.queryByRole("alert")).toBeNull();
  fireEvent.click(screen.getByText("Review"));
  const message = screen.getByRole("alert");
  expect(message.textContent).toBe("Enter a Runtime ID.");
  expect(field.closest("label")?.nextElementSibling).toBe(message);
  expect(field.getAttribute("aria-describedby")).toBe(message.id);
  expect(field.getAttribute("aria-invalid")).toBe("true");
  expect(document.activeElement).toBe(field);
  fireEvent.change(field, { target: { value: "Invalid ID" } });
  expect(message.textContent).toContain("lowercase");
  fireEvent.change(field, { target: { value: "worker" } });
  expect(message.textContent).toContain("already in use");
  fireEvent.change(field, { target: { value: "another" } });
  expect(screen.queryByRole("alert")).toBeNull();
  expect(field.getAttribute("aria-describedby")).toBeNull();
  expect(field.getAttribute("aria-invalid")).toBe("false");
  fireEvent.click(screen.getByText("Review"));
  expect(screen.getByText("Add and check")).toBeTruthy();
});
test("detected CLIs without ACP appear as unavailable items and link to their adapters", async () => {
  const api = vi
    .spyOn(client, "runtimes")
    .mockResolvedValueOnce(runtimes)
    .mockResolvedValueOnce({
      candidates: [],
      hints: [
        { base: "claude", registryId: "claude-acp" },
        { base: "codex", registryId: "codex-acp" },
      ],
    })
    .mockResolvedValueOnce({
      choices: ["claude", "codex"].map((name) => ({
        name,
        registryId: name + "-acp",
        version: "1.0.0",
        distribution: "npx" as const,
        reference: name + "-acp@1.0.0",
        fingerprint: revision,
      })),
    });
  showRuntimes();
  openRuntime("online");
  await screen.findByText("worker");
  fireEvent.click(screen.getByText("Add runtime"));
  await screen.findByText("claude");
  expect(screen.queryByText(/Installed programs|No matching programs/)).toBeNull();
  expect(screen.getAllByText("ACP adapter missing")).toHaveLength(2);
  for (const name of ["claude", "codex"])
    expect(screen.getByRole("radio", { name }).hasAttribute("disabled")).toBe(true);
  expect(screen.getByText("Review").hasAttribute("disabled")).toBe(true);
  expect(api).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole("button", { name: "View claude-acp in ACP Registry" }));
  await screen.findByRole("radio", { name: /claude\s*1.0.0\s*npx/ });
  expect(screen.queryByText(/claude-acp@1.0.0/)).toBeNull();
  expect(screen.getByRole("link", { name: /View on npm/ }).getAttribute("href")).toBe(
    "https://www.npmjs.com/package/claude-acp/v/1.0.0",
  );
  expect(screen.getAllByRole("radio")).toHaveLength(1);
  expect(screen.getByText("Review").hasAttribute("disabled")).toBe(true);
  expect(api).toHaveBeenLastCalledWith(online.daemonId, "runtimes.registry", {});
});
test("registry links use the pinned package version even when the runner is missing", async () => {
  const base = { registryId: "tool", name: "Tool", version: "1.0.0", fingerprint: revision };
  vi.spyOn(client, "runtimes")
    .mockResolvedValueOnce(runtimes)
    .mockResolvedValueOnce({ candidates: [], hints: [] })
    .mockResolvedValueOnce({
      choices: [
        { ...base, distribution: "npx", reference: "@owner/tool-acp@2.0.0-beta.1" },
        { ...base, distribution: "uvx", reference: "tool-acp@3.0.1", reason: "Requires uvx" },
        {
          ...base,
          registryId: "other",
          distribution: "uvx",
          reference: "https://example.test/other@1.0.0",
          reason: "Unsupported package reference",
        },
      ],
    });
  showRuntimes();
  openRuntime("online");
  await screen.findByText("worker");
  fireEvent.click(screen.getByText("Add runtime"));
  fireEvent.click(screen.getByText("ACP Registry"));
  const npm = await screen.findByRole("link", { name: /View on npm/ });
  const pypi = screen.getByRole("link", { name: /View on PyPI/ });
  expect(npm.getAttribute("href")).toBe(
    "https://www.npmjs.com/package/@owner/tool-acp/v/2.0.0-beta.1",
  );
  expect(pypi.getAttribute("href")).toBe("https://pypi.org/project/tool-acp/3.0.1/");
  for (const link of [npm, pypi]) expect(link.getAttribute("target")).toBe("_blank");
  expect(screen.getByRole("radio", { name: /Requires uvx/ }).hasAttribute("disabled")).toBe(true);
  expect(screen.getByText("Review").hasAttribute("disabled")).toBe(true);
});
test("registry binaries link to the release and keep archive details for review", async () => {
  const reference = "https://github.com/example/tool/releases/download/v1.0.0/tool.zip";
  const sha256 = "a".repeat(64);
  vi.spyOn(client, "runtimes")
    .mockResolvedValueOnce(runtimes)
    .mockResolvedValueOnce({ candidates: [], hints: [] })
    .mockResolvedValueOnce({
      choices: [
        {
          registryId: "tool-acp",
          name: "Tool",
          version: "1.0.0",
          distribution: "binary",
          fingerprint: revision,
          target: "darwin-aarch64",
          reference,
          sha256,
        },
      ],
    });
  showRuntimes();
  openRuntime("online");
  await screen.findByText("worker");
  fireEvent.click(screen.getByText("Add runtime"));
  fireEvent.change(screen.getByLabelText("Runtime ID"), { target: { value: "another" } });
  fireEvent.click(screen.getByText("ACP Registry"));
  const link = await screen.findByRole("link", { name: /View release for Tool/ });
  expect(link.getAttribute("href")).toBe("https://github.com/example/tool/releases/tag/v1.0.0");
  expect(link.getAttribute("target")).toBe("_blank");
  expect(screen.queryByText(/darwin-aarch64|tool\.zip|SHA-256/)).toBeNull();
  expect(screen.getByText("Review").hasAttribute("disabled")).toBe(true);
  fireEvent.click(screen.getByRole("radio", { name: /Tool\s*1.0.0\s*binary/ }));
  fireEvent.click(screen.getByText("Review"));
  expect(screen.getByText(reference)).toBeTruthy();
  expect(screen.getByText(sha256)).toBeTruthy();
});
test("rescan, unavailable tools and digest review do not execute software on cancel", async () => {
  const base = { registryId: "tool", name: "Tool", version: "1", fingerprint: revision };
  const api = vi
    .spyOn(client, "runtimes")
    .mockResolvedValueOnce(runtimes)
    .mockResolvedValueOnce({ candidates: [], hints: [] })
    .mockResolvedValueOnce({
      candidates: [
        { id: "opencode", command: "/bin/opencode", args: ["acp"], fingerprint: revision },
      ],
      hints: [],
    })
    .mockResolvedValueOnce({
      choices: [
        { ...base, distribution: "npx", reference: "pkg", reason: "Requires npx" },
        { ...base, distribution: "binary", reference: "https://example.test/agent" },
      ],
    });
  showRuntimes();
  openRuntime("online");
  await screen.findByText("worker");
  fireEvent.click(screen.getByText("Add runtime"));
  fireEvent.change(screen.getByLabelText("Runtime ID"), { target: { value: "another" } });
  await screen.findByText(/No matching programs/);
  fireEvent.click(screen.getByText("Rescan"));
  await screen.findByText("/bin/opencode acp");
  fireEvent.click(screen.getByText("ACP Registry"));
  await screen.findByText("Requires npx");
  expect(screen.queryByRole("link", { name: /View release/ })).toBeNull();
  expect(screen.getAllByRole("radio")[0].hasAttribute("disabled")).toBe(true);
  fireEvent.click(screen.getAllByRole("radio")[1]);
  fireEvent.click(screen.getByText("Review"));
  expect(screen.getByRole("dialog").textContent).toContain("No SHA-256");
  fireEvent.click(screen.getByText("Cancel"));
  expect(api).toHaveBeenCalledTimes(4);
});
test("custom replacement masks environment values and submits only the reviewed definition once", async () => {
  const reply = deferred<never>();
  const api = vi
    .spyOn(client, "runtimes")
    .mockResolvedValueOnce(runtimes)
    .mockResolvedValueOnce({ candidates: [], hints: [] })
    .mockReturnValueOnce(reply.promise);
  showRuntimes();
  openRuntime("online");
  fireEvent.click(await screen.findByRole("button", { name: "Edit runtime worker" }));
  expect(screen.getByRole("dialog", { name: "Edit runtime" })).toBeTruthy();
  fireEvent.click(screen.getByText("Custom"));
  fireEvent.change(screen.getByLabelText("Executable"), { target: { value: "tool" } });
  fireEvent.click(screen.getByText("Argument"));
  fireEvent.change(screen.getByLabelText("Argument 1"), { target: { value: "two words" } });
  fireEvent.click(screen.getByText("Environment variable"));
  fireEvent.change(screen.getByLabelText("Environment name 1"), { target: { value: "PROFILE" } });
  const field = screen.getByLabelText("Environment value 1");
  expect(field.getAttribute("type")).toBe("password");
  fireEvent.change(field, { target: { value: "hidden-value" } });
  fireEvent.click(screen.getByText("Review"));
  expect(screen.getByRole("dialog").textContent).not.toContain("hidden-value");
  expect(screen.getByText(/This replaces all settings/)).toBeTruthy();
  const confirm = screen.getByText("Save and check");
  fireEvent.click(confirm);
  fireEvent.click(confirm);
  expect(api).toHaveBeenCalledTimes(3);
  expect(api).toHaveBeenLastCalledWith(online.daemonId, "runtimes.replace", {
    revision,
    runtimeId: "worker",
    selection: {
      kind: "custom",
      command: "tool",
      args: ["two words"],
      env: { PROFILE: "hidden-value" },
    },
  });
  await act(async () => reply.reject(new RuntimeError("selection_changed")));
  await screen.findByText(/selection_changed/);
});
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: Error) => void;
  const promise = new Promise<T>((success, failure) => {
    resolve = success;
    reject = failure;
  });
  return { promise, resolve, reject };
}

function openDeletion() {
  const watch = vi.spyOn(client, "watch").mockReturnValue(vi.fn());
  const view = render(createElement(Dashboard));
  const snapshot = watch.mock.calls[0][0];
  act(() => snapshot([pending, online]));
  const row = daemonRow("online");
  const trigger = row.getByRole("button", { name: "Delete daemon" });
  fireEvent.click(trigger);
  const dialog = within(screen.getByRole("dialog"));
  return { watch, view, trigger, dialog, snapshot };
}

test("deletion confirms the exact ID, supports cancellation and sends only once", async () => {
  let finish!: () => void;
  const request = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const remove = vi.spyOn(client, "delete").mockReturnValue(request);
  const { trigger, dialog, snapshot, watch, view } = openDeletion();
  expect(dialog.getByText(online.name)).toBeTruthy();
  expect(dialog.getByText(online.daemonId)).toBeTruthy();
  expect(dialog.queryByText(pending.daemonId)).toBeNull();
  expect(dialog.getByText(/service and saved configuration/)).toBeTruthy();
  fireEvent.click(dialog.getByText("Cancel"));
  expect(remove).not.toHaveBeenCalled();
  expect(screen.getByRole("table", { name: "Daemons" }).contains(trigger)).toBe(true);
  fireEvent.click(trigger);
  const confirm = within(screen.getByRole("dialog")).getByRole("button", { name: "Delete daemon" });
  fireEvent.click(confirm);
  fireEvent.click(confirm);
  expect(remove).toHaveBeenCalledExactlyOnceWith(online.daemonId);
  const second = render(createElement(Dashboard));
  const otherSnapshot = watch.mock.calls[1][0];
  act(() => otherSnapshot([pending, online]));
  act(() => {
    snapshot([pending]);
    otherSnapshot([pending]);
  });
  await act(async () => finish());
  expect(screen.queryByRole("dialog")).toBeNull();
  for (const tab of [view, second]) {
    const table = within(tab.container);
    expect(table.queryByRole("row", { name: /online/ })).toBeNull();
    expect(table.getByRole("row", { name: /pending/ })).toBeTruthy();
  }
});

test("a failed deletion reports the problem and keeps the row while refreshing", async () => {
  vi.spyOn(client, "delete").mockRejectedValue(Error());
  const { dialog, watch, view } = openDeletion();
  fireEvent.click(dialog.getByText("Delete daemon"));
  expect((await dialog.findByRole("alert")).textContent).toContain("Could not confirm deletion");
  expect(watch).toHaveBeenCalledTimes(2);
  act(() => watch.mock.calls[1][0]([pending, online]));
  expect(within(view.container).getByText("linux", { selector: "td" })).toBeTruthy();
});

test("an already deleted ID closes the dialog and reconciles stale data", async () => {
  vi.spyOn(client, "delete").mockRejectedValue(new DaemonNotFound());
  const { dialog, watch } = openDeletion();
  await act(async () => {
    fireEvent.click(dialog.getByText("Delete daemon"));
  });
  expect(screen.queryByRole("dialog")).toBeNull();
  act(() => watch.mock.calls[1][0]([]));
  expect(screen.getByText("No daemons yet")).toBeTruthy();
});
import { defaults } from "./telegram/policy";
test.each([390, 1280])(
  "Telegram settings and access guidance are reachable at %i px",
  async (width) => {
    vi.spyOn(client, "getDirectory").mockResolvedValue({ users: [], groups: [] });
    const id = crypto.randomUUID();
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(width);
    vi.spyOn(client, "watch").mockReturnValue(vi.fn());
    const agentId = crypto.randomUUID();
    const agent = { agentId, name: "Developer", available: true } as import("./resources").Agent;
    vi.spyOn(client, "getAgent").mockResolvedValue(agent);
    vi.spyOn(client, "listAgents").mockResolvedValue({ agents: [agent] });
    vi.spyOn(client, "listConversations").mockResolvedValue({ conversations: [] });
    vi.spyOn(client, "getAssignments").mockResolvedValue({
      revision: 1,
      botId: id,
      assignments: [],
    });
    vi.spyOn(client, "listConnections").mockResolvedValue({
      connections: [
        {
          agentId,
          botId: id,
          revision: 1,
          enabled: false,
          settings: {
            ...defaults(),
            groups: [
              {
                chatId: "-5",
                topicScope: "selected",
                topics: [{ topicId: "general" }],
                audience: { kind: "everyone" },
                response: "addressed",
              },
            ],
          },
        },
      ],
    });
    vi.spyOn(client, "listBots").mockResolvedValue({
      bots: [
        {
          botId: id,
          connectedAgentIds: [agentId],
          revision: 1,
          status: "idle",
          diagnostic: null,
          identity: {
            id: "100",
            usernames: ["test_bot"],
            privacy: true,
            privateTopics: false,
            canJoin: true,
          },
        },
      ],
    });
    history.replaceState(null, "", "/#/agents/" + agentId + "?bot=" + id);
    render(createElement(Dashboard));
    await screen.findByText("Connection defaults");
    expect(screen.getByText("Check readiness")).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Choose topic" })).toBeTruthy();
    expect(screen.getAllByText(/eligible reply to the active original/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/stop another participant/).length).toBeGreaterThan(0);
    expect(screen.getAllByLabelText("Who can approve in Telegram")).toHaveLength(4);
    expect(screen.getAllByText(/Inherited from group/)).toHaveLength(1);
    if (width < 768) fireEvent.click(screen.getByLabelText("Toggle sidebar"));
    expect(await navigation().findByRole("link", { name: "Telegram" })).toBeTruthy();
  },
);

test("agent tabs and a specific missing bot survive direct links, reload and browser history", async () => {
  const { agent } = agentFixtures();
  const { agentId } = agent;
  const botId = crypto.randomUUID();
  const href = "#/agents/" + agentId;
  vi.spyOn(client, "watch").mockReturnValue(vi.fn());
  vi.spyOn(client, "getAgent").mockResolvedValue(agent);
  vi.spyOn(client, "listConnections").mockResolvedValue({ connections: [] });
  vi.spyOn(client, "listBots").mockResolvedValue({ bots: [] });
  vi.spyOn(client, "listAgents").mockResolvedValue({ agents: [] });
  vi.spyOn(client, "listConversations").mockResolvedValue({ conversations: [] });
  history.replaceState(null, "", "/" + href + "?bot=" + botId);
  const view = render(createElement(Dashboard));
  expect(await screen.findByText(/no longer connected/)).toBeTruthy();
  const current = async (name: string) => screen.findByRole("link", { name, current: "page" });
  expect((await current("Gateways")).getAttribute("href")).toBe(href);
  view.unmount();
  render(createElement(Dashboard));
  expect(await screen.findByText(/no longer connected/)).toBeTruthy();
  const config = screen.getByRole("link", { name: "Configuration" }).getAttribute("href");
  expect(config).toBe(href + "?tab=config");
  act(() => {
    location.hash = config!;
    window.dispatchEvent(new Event("hashchange"));
  });
  await current("Configuration");
  expect(screen.getByText(agent.workspace)).toBeTruthy();
  expect(screen.queryByText(/no longer connected/)).toBeNull();
  act(() => history.back());
  expect(await screen.findByText(/no longer connected/)).toBeTruthy();
  act(() => history.forward());
  await current("Configuration");
  expect(client.getAgent).toHaveBeenLastCalledWith(agentId);
});

test("switching agents or bots clears drafts, late checks and detection commands", async () => {
  vi.spyOn(client, "getDirectory").mockResolvedValue({ users: [], groups: [] });
  const [a, b, x, y] = Array.from({ length: 4 }, () => crypto.randomUUID());
  vi.spyOn(client, "watch").mockReturnValue(vi.fn());
  vi.spyOn(client, "getAgent").mockImplementation(
    async (agentId) => ({ agentId, name: "Agent", available: true }) as import("./resources").Agent,
  );
  vi.spyOn(client, "listAgents").mockResolvedValue({ agents: [] });
  vi.spyOn(client, "listConversations").mockResolvedValue({ conversations: [] });
  vi.spyOn(client, "getAssignments").mockImplementation(async (botId) => ({
    revision: 1,
    botId,
    assignments: [],
  }));
  vi.spyOn(client, "listConnections").mockImplementation(async (agentId) => ({
    connections: [x, y].map((botId) => ({
      agentId,
      botId,
      revision: 1,
      enabled: false,
      settings: defaults(),
    })),
  }));
  vi.spyOn(client, "listBots").mockResolvedValue({
    bots: [x, y].map((botId, i) => ({
      botId,
      connectedAgentIds: [a, b],
      revision: 1,
      status: "idle",
      diagnostic: null,
      identity: {
        id: String(i + 1),
        usernames: ["test_bot" + i],
        privacy: true,
        privateTopics: false,
        canJoin: true,
      },
    })),
  });
  let finish!: (report: import("./resources").Readiness) => void;
  vi.spyOn(client, "checkConnection").mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const cancel = vi.spyOn(client, "cancelDirectoryDiscovery").mockResolvedValue();
  const challenge = crypto.randomUUID();
  vi.spyOn(client, "startDirectoryDiscovery").mockResolvedValue({
    id: challenge,
    chatId: null,
    botId: y,
    kind: "user",
    revision: 1,
    candidate: null,
    state: "waiting",
    command: "/connect example",
    expires: Date.now() + 10000,
  });
  const go = (agentId: string, botId: string) =>
    act(() => {
      location.hash = "#/agents/" + agentId + "?bot=" + botId;
      window.dispatchEvent(new Event("hashchange"));
    });
  go(a, x);
  render(createElement(Dashboard));
  await screen.findByText("Connection defaults");
  fireEvent.click(screen.getByText("Check readiness"));
  fireEvent.click(screen.getByText("Enable private chats"));
  expect(screen.getByText("Save settings")).toBeTruthy();
  const draft = screen.getByLabelText("Enable private chats") as HTMLInputElement;
  const enabled = draft.checked;
  fireEvent.click(screen.getByLabelText("Toggle sidebar"));
  expect(screen.getByLabelText("Enable private chats")).toBe(draft);
  expect(draft.checked).toBe(enabled);
  expect(screen.getByText("Save settings")).toBeTruthy();
  go(a, y);
  await screen.findByText("Settings for @test_bot1");
  expect(screen.queryByText("Save settings")).toBeNull();
  await act(async () =>
    finish({
      revision: 1,
      checkedAt: new Date().toISOString(),
      results: [{ checkId: "polling", scope: x, status: "ready", message: "Old result" }],
    }),
  );
  expect(screen.queryByText("Old result")).toBeNull();
  fireEvent.keyDown(screen.getByRole("combobox", { name: "Private users" }), { key: "Enter" });
  fireEvent.keyDown(await screen.findByRole("option", { name: "Add user" }), { key: "Enter" });
  await screen.findByText("/connect example");
  go(b, y);
  await screen.findByText("Connection defaults");
  expect(cancel).toHaveBeenCalledWith(y, challenge);
  expect(screen.queryByText("/connect example")).toBeNull();
  expect(client.listConnections).toHaveBeenLastCalledWith(b);
});

test.each([390, 1280])(
  "Telegram directory navigation restores the list at %i px",
  async (width) => {
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(width);
    vi.spyOn(client, "watch").mockReturnValue(vi.fn());
    vi.spyOn(client, "listBots").mockResolvedValue({ bots: [] });
    vi.spyOn(client, "listAgents").mockResolvedValue({ agents: [] });
    const href = "#/gateways/telegram/users-groups";
    history.replaceState(null, "", "/" + href);
    const read = vi.spyOn(client, "getDirectory").mockResolvedValue({
      users: [{ name: null, userId: "123" }],
      groups: [{ chatId: "-5", name: "Team", topics: [{ topicId: "8", name: "Builds" }] }],
    });
    const ui = render(createElement(Dashboard));
    expect(await screen.findByText("Unnamed user")).toBeTruthy();
    expect(screen.queryByText("123")).toBeNull();
    const group = within(screen.getByRole("region", { name: "Groups" }));
    expect(group.getByText("Builds")).toBeTruthy();
    expect(group.queryByText("-5")).toBeNull();
    expect(group.queryByText("8")).toBeNull();
    expect(screen.getByRole("link", { name: "Add bot" }).getAttribute("href")).toBe(
      "#/gateways/telegram",
    );
    ui.unmount();
    render(createElement(Dashboard));
    await screen.findByText("Team");
    if (width < 768) fireEvent.click(screen.getByLabelText("Toggle sidebar"));
    const link = await screen.findByRole("link", { name: "Users & Groups", current: "page" });
    expect(link.getAttribute("href")).toBe(href);
    fireEvent.click(navigation().getByRole("link", { name: "Telegram" }));
    await screen.findByText("No Telegram bots yet");
    act(() => history.back());
    await screen.findByText("Builds");
    expect(read).toHaveBeenCalled();
  },
);

function navigation() {
  return within(screen.getByRole("navigation", { name: "Dashboard" }));
}
test("the rail preserves filters and the gateway subscription", () => {
  const watch = vi.spyOn(client, "watch").mockReturnValue(vi.fn());
  render(createElement(Dashboard));
  const [load, offline] = watch.mock.calls[0];
  act(() => load([pending, online]));
  const search = screen.getByRole("searchbox");
  fireEvent.change(search, { target: { value: online.daemonId } });
  act(offline);
  fireEvent.click(screen.getByLabelText("Toggle sidebar"));
  expect(navigation().getByRole("link", { name: "Daemons", current: "page" })).toBeTruthy();
  expect(screen.getByRole("searchbox")).toBe(search);
  expect(daemonRow("online")).toBeTruthy();
  expect(screen.queryByRole("row", { name: /pending/ })).toBeNull();
  const connection = screen.getByRole("status", { name: "Gateway connection" });
  expect(connection.textContent).toBe("Reconnecting");
  expect(connection.classList.contains("badge-frame")).toBe(true);
  act(() => load([pending, online]));
  expect(connection.textContent).toBe("Online");
  expect(watch).toHaveBeenCalledOnce();
});
test("mobile navigation restores focus on dismissal and closes after selection", async () => {
  vi.spyOn(window, "innerWidth", "get").mockReturnValue(390);
  vi.spyOn(client, "watch").mockReturnValue(vi.fn());
  render(createElement(Dashboard));
  const toggle = screen.getByLabelText("Toggle sidebar");
  fireEvent.click(toggle);
  fireEvent.keyDown(await screen.findByRole("dialog"), { key: "Escape" });
  await waitFor(() => expect(document.activeElement).toBe(toggle));
  fireEvent.click(toggle);
  fireEvent.click(navigation().getByRole("link", { name: "Daemons" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});
test("Telegram disclosure stays separate from its link and rail navigation", async () => {
  vi.spyOn(client, "watch").mockReturnValue(vi.fn());
  vi.spyOn(client, "getDirectory").mockResolvedValue({ users: [], groups: [] });
  vi.spyOn(client, "listBots").mockResolvedValue({ bots: [] });
  render(createElement(Dashboard));
  const toggle = screen.getByLabelText("Toggle sidebar");
  fireEvent.click(navigation().getByLabelText("Toggle Telegram submenu"));
  expect(navigation().queryByText("Users & Groups")).toBeNull();
  expect(location.hash).toBe("");
  fireEvent.click(toggle);
  const telegram = navigation().getByRole("button", { name: "Telegram" });
  expect(navigation().queryByText("Users & Groups")).toBeNull();
  fireEvent.keyDown(telegram, { key: "ArrowDown" });
  fireEvent.keyDown(await screen.findByRole("menu"), { key: "Escape" });
  await waitFor(() => expect(document.activeElement).toBe(telegram));
  expect(location.hash).toBe("");
  fireEvent.keyDown(telegram, { key: "Enter" });
  const items = await screen.findAllByRole("menuitem");
  expect(items.map((i) => i.textContent)).toEqual(["Telegram", "Users & Groups"]);
  fireEvent.keyDown(items[1], { key: "Enter" });
  await waitFor(() => expect(telegram.getAttribute("aria-current")).toBe("true"));
  expect(screen.queryByRole("menu")).toBeNull();
  fireEvent.click(toggle);
  expect(navigation().getByRole("link", { name: "Users & Groups", current: "page" })).toBeTruthy();
});

test("each route has one heading and detail ancestors keep their links", async () => {
  const watch = vi.spyOn(client, "watch").mockReturnValue(vi.fn());
  vi.spyOn(client, "listAgents").mockResolvedValue({ agents: [] });
  vi.spyOn(client, "listBots").mockResolvedValue({ bots: [] });
  vi.spyOn(client, "listConversations").mockResolvedValue({ conversations: [] });
  vi.spyOn(client, "getDirectory").mockResolvedValue({ groups: [], users: [] });
  vi.spyOn(client, "getAgent").mockRejectedValue(Error());
  vi.spyOn(client, "getConversation").mockRejectedValue(Error());
  const id = crypto.randomUUID();
  const filters = "?q=Build&agentId=" + id + "&status=active&archived=true";
  render(createElement(Dashboard));
  act(() => watch.mock.calls[0][0]([online, pending]));
  for (const [path, title, parent, href] of [
    ["#/", "Daemons"],
    ["#/agents", "Agents"],
    ["#/agents/" + id + "?tab=config", "Agent details", "Agents", "#/agents"],
    ["#/chats", "Chats"],
    ["#/chats/" + id + filters, "Conversation", "Chats", "#/chats" + filters],
    ["#/gateways/telegram", "Telegram"],
    ["#/gateways/telegram/" + id, "Bot details", "Telegram", "#/gateways/telegram"],
    ["#/gateways/telegram/users-groups", "Users & Groups", "Telegram", "#/gateways/telegram"],
  ]) {
    await act(async () => {
      location.hash = path;
      window.dispatchEvent(new Event("hashchange"));
    });
    const trail = within(screen.getByRole("navigation", { name: "Breadcrumb" }));
    expect(screen.getAllByRole("heading", { level: 1 })).toEqual([
      trail.getByRole("heading", { name: title }),
    ]);
    expect(screen.getByRole("status", { name: "Gateway connection" }).textContent).toBe("Online");
    if (parent) {
      const target = new URL(
        trail.getByRole("link", { name: parent }).getAttribute("href")!,
        location.href,
      );
      const expected = new URL(href, location.href);
      expect(target.hash.split("?")[0]).toBe(expected.hash.split("?")[0]);
      const query = (url: URL) => Object.fromEntries(new URLSearchParams(url.hash.split("?")[1]));
      expect(query(target)).toEqual(query(expected));
    }
  }
});

test("home, the parent and leaving the section clear the runtime host even on an unchanged hash", async () => {
  history.replaceState(null, "", "/#/");
  vi.spyOn(client, "runtimes").mockResolvedValue(runtimes);
  vi.spyOn(client, "listAgents").mockResolvedValue({ agents: [] });
  showRuntimes();
  for (const name of ["Daemons", "Agent Gateway"]) {
    openRuntime("online");
    await screen.findByText("worker");
    fireEvent.click(
      within(screen.getByRole("navigation", { name: "Breadcrumb" })).getByRole("link", { name }),
    );
    expect(screen.getByRole("table", { name: "Daemons" })).toBeTruthy();
  }
  openRuntime("online");
  fireEvent.click(navigation().getByRole("link", { name: "Agents" }));
  await screen.findByText("No agents yet");
  fireEvent.click(navigation().getByRole("link", { name: "Daemons" }));
  await screen.findByRole("table", { name: "Daemons" });
  expect(client.runtimes).toHaveBeenCalledTimes(3);
});

test("mobile Providers navigation and separate Pi and external pi controls", async () => {
  vi.spyOn(window, "innerWidth", "get").mockReturnValue(390);
  vi.spyOn(client, "listProviders").mockResolvedValue({ providers: [] });
  vi.spyOn(client, "runtimes").mockResolvedValue({
    revision,
    runtimes: [
      { runtimeId: "builtin:pi", builtin: true },
      { runtimeId: "pi", command: "external" },
    ],
  });
  showRuntimes();
  openRuntime("online");
  const table = within(await screen.findByRole("table", { name: "Configured runtimes" }));
  expect(table.getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual([
    "Runtime",
    "Command",
    "Status",
    "Actions",
  ]);
  const [, builtin, external] = table.getAllByRole("row");
  expect(
    within(builtin)
      .getAllByRole("cell")
      .map((cell) => cell.textContent),
  ).toEqual(["Built-in", "—", "Unknown", ""]);
  const cells = within(external).getAllByRole("cell");
  expect(cells[0].textContent).toBe("pi");
  expect(cells[1].textContent).toBe("external");
  expect(within(cells[2]).getByRole("button", { name: "Check pi. Unknown" })).toBeTruthy();
  expect(within(cells[3]).getAllByRole("button")).toHaveLength(2);
  expect(screen.getByRole("status", { name: "ACP v1 check for Built-in" })).toBeTruthy();
  expect(screen.queryByText("builtin:pi")).toBeNull();
  const checks = screen.getAllByRole("button", {
    name: /^(Check (Built-in|pi)\.|(Edit|Remove) runtime)/,
  });
  expect(checks.map((b) => b.getAttribute("aria-label"))).toEqual([
    "Check Built-in. Unknown",
    "Check pi. Unknown",
    "Edit runtime pi",
    "Remove runtime pi",
  ]);
  fireEvent.click(screen.getByText("Check all"));
  await waitFor(() => expect(screen.getAllByText("Ready")).toHaveLength(2));
  expect(vi.mocked(client.runtimes).mock.calls.slice(-2)).toEqual([
    [online.daemonId, "runtimes.check", { runtimeId: "builtin:pi" }],
    [online.daemonId, "runtimes.check", { runtimeId: "pi" }],
  ]);
  for (const action of ["Edit", "Remove"]) {
    expect(screen.queryByLabelText(action + " runtime Built-in")).toBeNull();
    expect(screen.getByLabelText(action + " runtime pi")).toBeTruthy();
  }
  fireEvent.click(screen.getByLabelText("Toggle sidebar"));
  fireEvent.click(navigation().getByRole("link", { name: "Providers" }));
  await screen.findByText("No providers yet");
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("MCP uses a direct rail link, preserves Telegram disclosure and reloads server details", async () => {
  const id = crypto.randomUUID();
  vi.spyOn(client, "watch").mockReturnValue(vi.fn());
  vi.spyOn(client, "listMcpServers").mockResolvedValue({ servers: [] });
  vi.spyOn(client, "getMcpServer").mockRejectedValue(Error());
  const view = render(createElement(Dashboard));
  const toggle = screen.getByLabelText("Toggle sidebar");
  fireEvent.click(navigation().getByLabelText("Toggle Telegram submenu"));
  fireEvent.click(toggle);
  const link = navigation().getByRole("link", { name: "MCP" });
  link.focus();
  expect(link.getAttribute("href")).toBe("#/integrations/mcp");
  fireEvent.click(link);
  await screen.findByRole("heading", { name: "MCP" });
  fireEvent.click(toggle);
  expect(navigation().getByRole("link", { name: "MCP", current: "page" })).toBeTruthy();
  expect(navigation().queryByText("Users & Groups")).toBeNull();
  view.unmount();
  history.replaceState(null, "", "/#/integrations/mcp/" + id);
  render(createElement(Dashboard));
  await screen.findByRole("heading", { name: "Server details" });
  expect(
    within(screen.getByLabelText("Breadcrumb"))
      .getByRole("link", { name: "MCP" })
      .getAttribute("href"),
  ).toBe("#/integrations/mcp");
  await waitFor(() => expect(client.getMcpServer).toHaveBeenCalledWith(id));
});
test("MCP server links preserve the selected tab across reload and history", async () => {
  const { server, catalog } = mcpFixture();
  const { agent } = agentFixtures();
  const href = "#/integrations/mcp/" + server.serverId;
  vi.spyOn(client, "watch").mockReturnValue(vi.fn());
  vi.spyOn(client, "listMcpServers").mockResolvedValue({ servers: [server] });
  vi.spyOn(client, "getMcpServer").mockResolvedValue(server);
  const tools = vi.spyOn(client, "getMcpTools").mockResolvedValue(catalog);
  const directory = vi.spyOn(client, "listAgents").mockResolvedValue({
    agents: server.agents.map((entry) => ({ ...agent, ...entry })),
  });
  history.replaceState(null, "", "/" + href);
  const view = render(createElement(Dashboard));
  const tabs = within(await screen.findByRole("navigation", { name: "Server details" }));
  expect(tabs.getByRole("link", { name: "Configure", current: "page" }).getAttribute("href")).toBe(
    href,
  );
  await screen.findByText("create_task");
  expect(screen.getByText(server.url)).toBeTruthy();
  expect(directory).not.toHaveBeenCalled();
  const agents = tabs.getByRole("link", { name: "Agents" });
  expect(agents.getAttribute("href")).toBe(href + "?tab=agents");
  fireEvent.click(agents);
  await tabs.findByRole("link", { name: "Agents", current: "page" });
  expect(screen.getByRole("button", { name: "Check" })).toBeTruthy();
  expect(screen.queryByRole("region", { name: "Basics" })).toBeNull();
  expect(screen.queryByText(server.url)).toBeNull();
  expect(screen.queryByRole("button", { name: "Refresh tools" })).toBeNull();
  view.unmount();
  render(createElement(Dashboard));
  const connected = await screen.findByRole("link", { name: agent.name });
  expect(connected.getAttribute("href")).toBe("#/agents/" + agent.agentId + "?tab=integrations");
  expect(tools).toHaveBeenCalledOnce();
  act(() => history.back());
  expect(
    within(await screen.findByRole("region", { name: "Basics" })).getByText(server.url),
  ).toBeTruthy();
  act(() => history.forward());
  await screen.findByRole("link", { name: agent.name });
  expect(screen.queryByText(server.url)).toBeNull();
  const trail = within(screen.getByRole("navigation", { name: "Breadcrumb" }));
  fireEvent.click(trail.getByRole("link", { name: "MCP" }));
  await screen.findByRole("table", { name: "MCP servers" });
  expect(location.hash).toBe("#/integrations/mcp");
});
test("agent Integrations loads only MCP assignments", async () => {
  const { agent } = agentFixtures();
  vi.spyOn(client, "watch").mockReturnValue(vi.fn());
  vi.spyOn(client, "getAgent").mockResolvedValue(agent);
  vi.spyOn(client, "listMcpServers").mockResolvedValue({ servers: [] });
  vi.spyOn(client, "listMcpConnections").mockResolvedValue({ connections: [] });
  const bots = vi.spyOn(client, "listConnections");
  history.replaceState(null, "", "/#/agents/" + agent.agentId + "?tab=integrations");
  render(createElement(Dashboard));
  await screen.findByRole("region", { name: "Integrations" });
  expect(screen.getByRole("link", { name: "Integrations", current: "page" })).toBeTruthy();
  expect(bots).not.toHaveBeenCalled();
  expect(client.listMcpConnections).toHaveBeenCalledWith(agent.agentId);
});
