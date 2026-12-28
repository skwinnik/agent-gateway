// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vite-plus/test";
import { cleanup, render, waitFor } from "@testing-library/react";
import { ProtectedApp } from "./gateway-entry.tsx";
const reply = (value: unknown): Response =>
  new Response(JSON.stringify(value), { headers: { "content-type": "application/json" } });
afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.channels;
  delete document.documentElement.dataset.registry;
  vi.unstubAllGlobals();
});
test("channel flag independently enables channel requests without registry requests", async () => {
  document.documentElement.dataset.channels = "enabled";
  const paths: string[] = [];
  vi.stubGlobal("fetch", async (path: string) => {
    paths.push(path);
    if (path === "/api/admin/status")
      return reply({ revision: "a".repeat(40), storageMode: "configured" });
    if (path === "/api/admin/channels") return reply({ channels: [] });
    throw new Error("Unexpected request");
  });
  render(<ProtectedApp />);
  await waitFor(() => expect(paths).toContain("/api/admin/channels"));
  expect(paths).not.toContain("/api/admin/registry");
});
test("without channel flag the protected page issues no channel requests", async () => {
  const paths: string[] = [];
  vi.stubGlobal("fetch", async (path: string) => {
    paths.push(path);
    return reply({ revision: "a".repeat(40), storageMode: "diskless" });
  });
  render(<ProtectedApp />);
  await waitFor(() => expect(paths).toContain("/api/admin/status"));
  expect(paths.some((path) => path.startsWith("/api/admin/channels"))).toBe(false);
});
