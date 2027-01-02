// @vitest-environment happy-dom
import { createElement as h } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { Dialog, DialogContent, DialogTitle, Select } from "@agent-gateway/ui-kit";

afterEach(cleanup);

function mount(disabled = false) {
  const change = vi.fn();
  const submit = vi.fn((event: Event) => event.preventDefault());
  const close = vi.fn();
  render(
    h(
      Dialog,
      { defaultOpen: true, onOpenChange: close },
      h(
        DialogContent,
        { "aria-describedby": undefined },
        h(DialogTitle, null, "Environment"),
        h(
          "form",
          { onSubmit: (event) => submit(event.nativeEvent) },
          h(Select, {
            label: "Agent",
            placeholder: "Pick one",
            disabled,
            options: [
              { value: "first", label: "Developer", detail: "Local" },
              { value: "locked", label: "Unavailable", disabled: true },
              { value: "second", label: "Developer", detail: "Remote" },
            ],
            onChange: change,
          }),
        ),
      ),
    ),
  );
  return { trigger: screen.getByRole("combobox"), change, submit, close };
}

test("can omit the trigger title without losing the accessible name or value", () => {
  render(
    h(Select, {
      label: "Workspace",
      value: "none",
      options: [{ label: "None", value: "none" }],
      showTitle: false,
      onChange: vi.fn(),
    }),
  );
  const select = screen.getByRole("combobox", { name: "Workspace" });
  expect(select.textContent).toBe("None");
  expect(select.hasAttribute("title")).toBe(false);
});

test("pointer selection uses the option ID and restores focus inside the dialog", async () => {
  const { trigger, change, submit, close } = mount();
  expect(trigger.getAttribute("type")).toBe("button");
  fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" });
  fireEvent.click(await screen.findByRole("option", { name: /Developer.*Remote/ }));
  expect(change).toHaveBeenCalledExactlyOnceWith("second");
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  expect(close).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
});

test("keyboard selection and Escape close only the list without submitting", async () => {
  const { trigger, change, submit, close } = mount();
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  const first = await screen.findByRole("option", { name: /Local/ });
  fireEvent.keyDown(first, { key: "Enter" });
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  expect(change).toHaveBeenCalledExactlyOnceWith("first");
  fireEvent.keyDown(trigger, { key: "Enter" });
  const list = await screen.findByRole("listbox");
  fireEvent.keyDown(list, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
  expect(change).toHaveBeenCalledOnce();
  expect(close).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
});

test("disabled controls cannot open the list", () => {
  const { trigger, change } = mount(true);
  expect(trigger.hasAttribute("disabled")).toBe(true);
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" });
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(change).not.toHaveBeenCalled();
});

test("disabled choices are labelled and cannot be selected", async () => {
  const { trigger, change } = mount();
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  const locked = await screen.findByRole("option", { name: "Unavailable" });
  expect(locked.getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(locked);
  expect(change).not.toHaveBeenCalled();
});

test("selected details keep their own lines and the field keeps its name", () => {
  const detail = "Online\n/" + "workspaces/".repeat(20);
  render(
    h(Select, {
      label: "Host",
      value: "second",
      onChange: vi.fn(),
      options: [
        { value: "first", label: "Developer", detail: "Offline" },
        { value: "second", label: "Developer", detail },
      ],
    }),
  );
  const trigger = screen.getByRole("combobox", { name: "Host" });
  expect(trigger.textContent).toBe("Developer");
  expect(trigger.title).toBe("Developer\n" + detail);
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  expect(screen.getByText(/Online/).textContent).toBe(detail);
});
