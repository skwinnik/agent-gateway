// @vitest-environment happy-dom
import { createElement as h, createRef } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { Radio, Checkbox } from "@agent-gateway/ui-kit";

afterEach(cleanup);

test("native labels, checked values, fieldsets and refs survive composition", () => {
  const box = createRef<HTMLInputElement>();
  const radio = createRef<HTMLInputElement>();
  const change = vi.fn();
  const view = (disabled: boolean) =>
    h(
      "fieldset",
      { disabled },
      h(
        "label",
        null,
        "Private chats",
        h(Checkbox, { ref: box, defaultChecked: true, onChange: change }),
      ),
      h(
        "label",
        null,
        "Service",
        h(Radio, { ref: radio, name: "mode", value: "setup", onChange: change }),
      ),
    );
  const { rerender } = render(view(true));
  expect(screen.getByRole("checkbox", { name: "Private chats", checked: true })).toBe(box.current);
  expect(screen.getByRole("radio", { name: "Service", checked: false })).toBe(radio.current);
  // happy-dom does not suppress synthetic clicks inside disabled fieldsets.
  for (const control of [box.current, radio.current]) {
    expect(control?.closest("fieldset")?.disabled).toBe(true);
  }
  rerender(view(false));
  fireEvent.click(box.current!);
  fireEvent.click(radio.current!);
  expect(box.current!.checked).toBe(false);
  expect(radio.current!.checked).toBe(true);
  expect(radio.current!.value).toBe("setup");
  expect(change).toHaveBeenCalledTimes(2);
});
