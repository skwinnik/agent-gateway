// @vitest-environment jsdom
import { expect, test, vi } from "vite-plus/test";
import { act } from "@testing-library/react";
import { hydrateRoot } from "react-dom/client";
import { ProtectedApp } from "./gateway-entry.tsx";
import { renderInitial } from "./gateway-ssr.tsx";

test("protected fallback hydrates with matching content and hidden Refresh", async () => {
  const container = document.createElement("div");
  container.innerHTML = renderInitial();
  expect(container.querySelector("#admin-refresh")?.hasAttribute("hidden")).toBe(true);
  document.body.append(container);
  const recoveries: unknown[] = [];
  let resolve: (response: Response) => void = () => undefined;
  vi.stubGlobal(
    "fetch",
    async () =>
      await new Promise<Response>((done) => {
        resolve = done;
      }),
  );
  const root = hydrateRoot(container, <ProtectedApp />, {
    onRecoverableError: (error) => recoveries.push(error),
  });
  try {
    await act(async () => undefined);
    expect(recoveries).toHaveLength(0);
    expect(container.querySelector("#admin-refresh")?.hasAttribute("hidden")).toBe(false);
    await act(async () =>
      resolve(
        new Response(JSON.stringify({ revision: "a".repeat(40), storageMode: "diskless" }), {
          headers: { "content-type": "application/json" },
        }),
      ),
    );
    expect(container.querySelector("#admin-revision")?.textContent).toBe("a".repeat(40));
    expect(container.querySelector("#admin-refresh")?.hasAttribute("hidden")).toBe(false);
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
