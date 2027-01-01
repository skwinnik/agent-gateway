// @vitest-environment happy-dom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, test, expect, vi } from "vite-plus/test";
import { client, ManagementError } from "../client";
import { studio, keys } from "../catalog/providers";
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
test("masked headers preserve omitted values and a changed URL requires reentry", async () => {
  const update = vi.spyOn(client, "updateProvider").mockResolvedValue(studio);
  open();
  const trigger = await screen.findByText("Edit provider");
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
  fireEvent.click(screen.getByText("Remove key"));
  expect((await screen.findByRole("alert")).textContent).toContain("Reassign");
});
test.each(["Bearer", "X-API-Key", "No key"])(
  "chooses %s independently of additional headers",
  async (label) => {
    open();
    fireEvent.click(await screen.findByText("Edit provider"));
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Authentication" }), {
      key: "ArrowDown",
    });
    fireEvent.click(await screen.findByRole("option", { name: label }));
    expect(screen.queryByLabelText("Key header")).toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>("Header name 2").value).toBe("X-Proxy-Token");
  },
);
