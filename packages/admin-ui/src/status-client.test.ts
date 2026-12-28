// @vitest-environment jsdom
import { expect, test } from "vite-plus/test";
import { readGatewayStatus, type StatusWork } from "./status-client.ts";

const revision = "a".repeat(40);
const valid = JSON.stringify({ revision, storageMode: "diskless" });
function work(): StatusWork {
  return { controller: new AbortController(), deadline: performance.now() + 5000, reader: null };
}
function response(chunks: Uint8Array[], options: ResponseInit = {}): Response {
  let next = 0;
  return new Response(
    new ReadableStream<Uint8Array>({
      pull(controller) {
        if (next === chunks.length) controller.close();
        else {
          const chunk = chunks[next++];
          if (chunk) controller.enqueue(chunk);
        }
      },
    }),
    { status: 200, headers: { "content-type": "application/json" }, ...options },
  );
}
const bytes = (value: string): Uint8Array => new TextEncoder().encode(value);

test("the status request stays same-origin and accepts a complete 1024-byte reply", async () => {
  const task = work();
  const request: typeof fetch = async (input, init) => {
    expect(input).toBe("/api/admin/status");
    expect(init).toMatchObject({
      method: "GET",
      mode: "same-origin",
      cache: "no-store",
      redirect: "error",
      signal: task.controller.signal,
    });
    expect(init?.credentials).toBeUndefined();
    expect(init?.headers).toBeUndefined();
    return response([bytes(valid), bytes(" ".repeat(1024 - bytes(valid).length))]);
  };
  expect(await readGatewayStatus(task, request)).toEqual({ revision, storageMode: "diskless" });
  expect(task.reader).toBeNull();
});

test.each([
  ["extra fields", JSON.stringify({ revision, storageMode: "diskless", extra: true })],
  ["wrong mode", JSON.stringify({ revision, storageMode: "unknown" })],
  ["short revision", JSON.stringify({ revision: "a", storageMode: "diskless" })],
  ["uppercase revision", JSON.stringify({ revision: "A".repeat(40), storageMode: "diskless" })],
  ["malformed JSON", "{"],
])("rejects %s", async (_label, payload) => {
  const task = work();
  await expect(readGatewayStatus(task, async () => response([bytes(payload)]))).rejects.toThrow();
});

test("rejects raw invalid UTF-8 and byte 1025 despite a short content-length", async () => {
  await expect(
    readGatewayStatus(work(), async () => response([new Uint8Array([0xc3, 0x28])])),
  ).rejects.toThrow();
  await expect(
    readGatewayStatus(work(), async () =>
      response([bytes(valid), bytes(" ".repeat(1025 - bytes(valid).length))], {
        headers: { "content-type": "application/json", "content-length": "1" },
      }),
    ),
  ).rejects.toThrow("Oversized status");
});

test("rejects redirects, MIME mismatches, and failed streams", async () => {
  const redirected = response([bytes(valid)]);
  Object.defineProperty(redirected, "redirected", { value: true });
  await expect(readGatewayStatus(work(), async () => redirected)).rejects.toThrow();
  await expect(
    readGatewayStatus(work(), async () =>
      response([bytes(valid)], {
        headers: { "content-type": "text/plain" },
      }),
    ),
  ).rejects.toThrow();
  const failed = new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.error(new Error("stream failed"));
      },
    }),
    { headers: { "content-type": "application/json" } },
  );
  await expect(readGatewayStatus(work(), async () => failed)).rejects.toThrow();
});

test.each([403, 404, 206])("rejects HTTP %i", async (status) => {
  const task = work();
  await expect(
    readGatewayStatus(task, async () => response([bytes(valid)], { status })),
  ).rejects.toThrow();
});
