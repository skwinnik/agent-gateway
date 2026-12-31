// @vitest-environment happy-dom
import { createElement as h } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { Dialog, DialogContent } from "@agent-gateway/ui-kit";
import { client } from "../client";
import { RuntimeWizard } from "./runtime-wizard";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test("reselecting the active source preserves the program and switching sources preserves the ID", async () => {
  const fingerprint = "a".repeat(64);
  const load = vi
    .spyOn(client, "runtimes")
    .mockResolvedValueOnce({
      candidates: [{ id: "local", command: "/bin/local", args: [], fingerprint }],
      hints: [],
    })
    .mockResolvedValueOnce({
      choices: [
        {
          registryId: "remote",
          name: "Remote",
          version: "1.0.0",
          distribution: "npx",
          reference: "remote@1.0.0",
          fingerprint,
        },
      ],
    });
  render(
    h(
      Dialog,
      { defaultOpen: true },
      h(
        DialogContent,
        null,
        h(RuntimeWizard, {
          host: {
            name: "Studio",
            daemonId: crypto.randomUUID(),
            os: "darwin",
            version: "1",
            state: "online",
          },
          existing: [],
          busy: false,
          save: vi.fn(),
          cancel: vi.fn(),
        }),
      ),
    ),
  );
  const id = screen.getByLabelText("Runtime ID");
  fireEvent.change(id, { target: { value: "work" } });
  const local = await screen.findByRole("radio", { name: /local/ });
  fireEvent.click(local);
  fireEvent.click(screen.getByRole("button", { name: "Detected", pressed: true }));
  expect(screen.getByRole("radio", { checked: true })).toBe(local);
  expect(load).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "ACP Registry" }));
  const remote = await screen.findByRole("radio", { name: /Remote/ });
  expect(screen.getByDisplayValue("work")).toBe(id);
  expect(screen.getByRole("button", { name: "Review" }).hasAttribute("disabled")).toBe(true);
  fireEvent.click(remote);
  const search = screen.getByRole("searchbox", { name: "Search Registry" });
  fireEvent.change(search, { target: { value: "absent" } });
  expect(screen.queryByRole("radio")).toBeNull();
  expect(screen.getByRole("button", { name: "Review" }).hasAttribute("disabled")).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "ACP Registry", pressed: true }));
  expect(screen.getByDisplayValue("absent")).toBe(search);
  expect(load).toHaveBeenCalledTimes(2);
});
