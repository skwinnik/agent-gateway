// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vite-plus/test";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { ProtectedApp } from "./gateway-entry.tsx";

const status = (revision = "a".repeat(40)) => JSON.stringify({ revision, storageMode: "diskless" });
const reply = (value: string): Response =>
  new Response(value, { status: 200, headers: { "content-type": "application/json" } });
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("Refresh clears old values, ignores superseded work and recovers", async () => {
  const user = userEvent.setup();
  let firstResolve: (response: Response) => void = () => undefined;
  let secondResolve: (response: Response) => void = () => undefined;
  const first = new Promise<Response>((resolve) => {
    firstResolve = resolve;
  });
  const second = new Promise<Response>((resolve) => {
    secondResolve = resolve;
  });
  const calls: AbortSignal[] = [];
  const request: typeof fetch = async (_input, init) => {
    if (init?.signal instanceof AbortSignal) calls.push(init.signal);
    return calls.length === 1 ? first : second;
  };
  vi.stubGlobal("fetch", request);
  render(<ProtectedApp />);
  await waitFor(() => expect(calls.length).toBe(1));
  const button = screen.getByRole("button", { name: "Refresh" });
  await user.click(button);
  expect(calls[0]?.aborted).toBe(true);
  expect(document.querySelector("#admin-revision")?.textContent).toBe("");
  firstResolve(reply(status()));
  secondResolve(reply(status("b".repeat(40))));
  await waitFor(() =>
    expect(document.querySelector("#admin-revision")?.textContent).toBe("b".repeat(40)),
  );
  expect(document.querySelector("#admin-message")?.textContent).toBe("Status updated.");
});

test("failed status clears fields and never retries", async () => {
  const request = vi.fn<typeof fetch>(async () => reply(status()));
  vi.stubGlobal("fetch", request);
  render(<ProtectedApp />);
  await waitFor(() =>
    expect(document.querySelector("#admin-revision")?.textContent).toBe("a".repeat(40)),
  );
  request.mockImplementation(async () => new Response("denied", { status: 403 }));
  await userEvent.setup().click(screen.getByRole("button", { name: "Refresh" }));
  await waitFor(() =>
    expect(document.querySelector("#admin-message")?.textContent).toBe(
      "Status unavailable. Refresh to try again.",
    ),
  );
  expect(document.querySelector("#admin-revision")?.textContent).toBe("");
  expect(request).toHaveBeenCalledTimes(2);
  request.mockImplementation(async () => reply(status("b".repeat(40))));
  const user = userEvent.setup();
  const refresh = screen.getByRole("button", { name: "Refresh" });
  refresh.focus();
  await user.keyboard("{Enter}");
  await waitFor(() =>
    expect(document.querySelector("#admin-revision")?.textContent).toBe("b".repeat(40)),
  );
  expect(document.activeElement).toBe(refresh);
  expect(request).toHaveBeenCalledTimes(3);
});

test("keyboard Refresh clears successful values while busy and unmount aborts", async () => {
  let resolve: (response: Response) => void = () => undefined;
  const pending = new Promise<Response>((done) => {
    resolve = done;
  });
  const request = vi
    .fn<typeof fetch>()
    .mockImplementationOnce(async () => reply(status()))
    .mockImplementationOnce(async () => pending);
  vi.stubGlobal("fetch", request);
  const view = render(<ProtectedApp />);
  await waitFor(() =>
    expect(document.querySelector("#admin-revision")?.textContent).toBe("a".repeat(40)),
  );
  const refresh = screen.getByRole("button", { name: "Refresh" });
  refresh.focus();
  await userEvent.setup().keyboard("{Enter}");
  expect(document.querySelector("#admin-status")?.getAttribute("aria-busy")).toBe("true");
  expect(document.querySelector("#admin-revision")?.textContent).toBe("");
  expect(document.querySelector("#admin-storage-mode")?.textContent).toBe("");
  const signal = request.mock.calls[1]?.[1]?.signal;
  view.unmount();
  expect(signal?.aborted).toBe(true);
  resolve(reply(status("b".repeat(40))));
  await Promise.resolve();
  expect(request).toHaveBeenCalledTimes(2);
});
