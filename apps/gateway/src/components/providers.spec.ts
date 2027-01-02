// @vitest-environment happy-dom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, test, expect, vi } from "vite-plus/test";
import { client, ManagementError } from "../client";
import { studio, keys, local } from "../catalog/providers";
import { Providers } from "./providers";
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
function open() {
  vi.spyOn(client, "listProviders").mockResolvedValue({ providers: [studio] });
  vi.spyOn(client, "listProviderKeys").mockResolvedValue({ keys });
  render(createElement(Providers));
}
test("the empty list offers one action and the provider form needs no introduction", async () => {
  vi.spyOn(client, "listProviders").mockResolvedValue({ providers: [] });
  const create = vi.spyOn(client, "createProvider").mockResolvedValue(studio);
  render(createElement(Providers));
  await screen.findByText("No providers yet");
  expect(document.body.textContent).not.toMatch(/\bPi\b|\bdaemons?\b/i);
  fireEvent.click(screen.getByRole("button", { name: "Add provider" }));
  const dialog = screen.getByRole("dialog", { name: "Add provider" });
  expect(dialog.hasAttribute("aria-describedby")).toBe(false);
  expect(dialog.textContent).not.toMatch(/\bPi\b|\bdaemons?\b/i);
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: studio.name } });
  fireEvent.change(screen.getByLabelText("Base URL"), { target: { value: studio.baseUrl } });
  fireEvent.click(screen.getByText("Save"));
  await waitFor(() =>
    expect(create).toHaveBeenCalledExactlyOnceWith({
      name: studio.name,
      baseUrl: studio.baseUrl,
      auth: { mode: "bearer" },
      headers: [],
    }),
  );
});
test("adds a key to the selected provider", async () => {
  const create = vi.spyOn(client, "createProviderKey").mockResolvedValue(keys[0]);
  open();
  fireEvent.click(await screen.findByRole("button", { name: "Add key to Studio" }));
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Team" } });
  fireEvent.change(screen.getByLabelText("Secret"), { target: { value: "synthetic" } });
  fireEvent.click(screen.getByText("Save"));
  await waitFor(() =>
    expect(create).toHaveBeenCalledExactlyOnceWith(studio.providerId, {
      name: "Team",
      secret: "synthetic",
    }),
  );
});
test("keeps operator names in accessible actions and shows no-key status once", async () => {
  const name = "Pi daemon";
  vi.spyOn(client, "listProviders").mockResolvedValue({ providers: [{ ...local, name }] });
  vi.spyOn(client, "listProviderKeys").mockResolvedValue({ keys: [] });
  render(createElement(Providers));
  await screen.findByRole("heading", { name });
  expect(screen.getByRole("button", { name: "Edit provider " + name })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Remove provider " + name })).toBeTruthy();
  expect(document.body.textContent?.match(/No key/g)).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "Add key to " + name }));
  const dialog = screen.getByRole("dialog", { name: "Add key to " + name });
  expect(dialog.textContent).toContain("can’t view the secret after saving");
});
test("confirms the provider and the effect on its keys once", async () => {
  open();
  fireEvent.click(await screen.findByLabelText("Remove provider Studio"));
  const dialog = screen.getByRole("dialog", { name: "Remove provider “Studio”?" });
  expect(dialog.textContent).toContain("This also removes all its keys.");
});
test.each(["Add provider", "Edit provider Studio"])(
  "%s keeps Add header after the rows through the 16-header limit",
  async (action) => {
    open();
    fireEvent.click(await screen.findByRole("button", { name: action }));
    const add = screen.getByRole<HTMLButtonElement>("button", { name: "Add header" });
    const headers = () =>
      screen
        .getAllByRole("button", { name: /^(Remove header \d+|Add header)$/ })
        .map((b) => b.getAttribute("aria-label") ?? b.textContent);
    const count = action === "Add provider" ? 0 : studio.headers.length;
    expect(headers()).toEqual([
      ...studio.headers.slice(0, count).map((_, i) => "Remove header " + (i + 1)),
      "Add header",
    ]);
    for (let i = count; i < 16; i++) fireEvent.click(add);
    expect(add.disabled).toBe(true);
    expect(headers().slice(-2)).toEqual(["Remove header 16", "Add header"]);
    fireEvent.click(screen.getByLabelText("Remove header 3"));
    expect(headers().slice(-2)).toEqual(["Remove header 15", "Add header"]);
    expect(add.disabled).toBe(false);
    if (count) expect(screen.getByLabelText<HTMLInputElement>("Header value 1").value).toBe("");
  },
);

test("masked headers preserve omitted values and a changed URL requires reentry", async () => {
  const update = vi.spyOn(client, "updateProvider").mockResolvedValue(studio);
  open();
  const trigger = await screen.findByRole("button", { name: "Edit provider Studio" });
  trigger.focus();
  fireEvent.click(trigger);
  const header = screen.getByLabelText<HTMLInputElement>("Header value 1");
  expect(header.type).toBe("password");
  expect(header.value).toBe("");
  const url = screen.getByLabelText("Base URL");
  fireEvent.change(url, { target: { value: "https://other.example/v1" } });
  expect(header.required).toBe(true);
  expect(screen.getByLabelText("New secret for Work")).toBeTruthy();
  fireEvent.change(url, { target: { value: studio.baseUrl } });
  fireEvent.change(header, { target: { value: "proxy-example" } });
  fireEvent.click(screen.getByText("Save"));
  await waitFor(() =>
    expect(update).toHaveBeenCalledExactlyOnceWith(studio.providerId, {
      name: studio.name,
      baseUrl: studio.baseUrl,
      auth: studio.auth,
      headers: [{ name: "Authorization", value: "proxy-example" }, { name: "X-Proxy-Token" }],
    }),
  );
  await waitFor(() => expect(document.activeElement).toBe(trigger));
});
test("rotate a single key without displaying its old value and surface dependency conflicts", async () => {
  const update = vi.spyOn(client, "updateProviderKey").mockResolvedValue(keys[0]);
  vi.spyOn(client, "deleteProviderKey").mockRejectedValue(
    new ManagementError("provider_in_use", "Reassign dependent agents first."),
  );
  open();
  fireEvent.click(await screen.findByLabelText("Edit key Work"));
  const dialog = screen.getByRole("dialog", { name: "Edit key for Studio" });
  expect(dialog.textContent).toContain("all agents using this key");
  expect(dialog.textContent).not.toMatch(/\bPi\b|\bdaemons?\b/i);
  const secret = screen.getByLabelText<HTMLInputElement>("New secret");
  expect(secret.type).toBe("password");
  expect(secret.value).toBe("");
  fireEvent.change(secret, { target: { value: "synthetic" } });
  fireEvent.click(screen.getByText("Save"));
  await waitFor(() =>
    expect(update).toHaveBeenCalledWith(studio.providerId, keys[0].keyId, {
      name: "Work",
      secret: "synthetic",
    }),
  );
  fireEvent.click(await screen.findByLabelText("Remove key Work"));
  expect(screen.getByRole("dialog", { name: "Remove key “Work” from Studio?" })).toBeTruthy();
  fireEvent.click(screen.getByText("Remove key"));
  expect((await screen.findByRole("alert")).textContent).toContain("Reassign");
});
test.each(["Bearer", "X-API-Key", "No key"])(
  "chooses %s independently of additional headers",
  async (label) => {
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Edit provider Studio" }));
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Authentication" }), {
      key: "ArrowDown",
    });
    fireEvent.click(await screen.findByRole("option", { name: label }));
    expect(screen.queryByLabelText("Key header")).toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>("Header name 2").value).toBe("X-Proxy-Token");
  },
);
