// @vitest-environment jsdom
import { expect, test, vi } from "vite-plus/test";
import { readRegistry, issueRegistryLink, type RegistryWork } from "./registry-client.ts";

const id = "00000000-0000-4000-8000-000000000001";
const snapshot = { defaultTtlMinutes: 15, links: [{ id, createdAt: 1, expiresAt: 2 }], agents: [] };
const json = (value: unknown, status = 200): Response =>
  new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
const work = (): RegistryWork => ({
  controller: new AbortController(),
  deadline: performance.now() + 5000,
  reader: null,
});

test("registry reads use a bounded, same-origin request and validate exact fields", async () => {
  const task = work();
  const result = await readRegistry(task, async (input, init) => {
    expect(input).toBe("/api/admin/registry");
    expect(init).toMatchObject({
      method: "GET",
      mode: "same-origin",
      cache: "no-store",
      redirect: "error",
      signal: task.controller.signal,
    });
    return json(snapshot);
  });
  expect(result).toEqual(snapshot);
  await expect(
    readRegistry(work(), async () => json({ ...snapshot, extra: true })),
  ).rejects.toThrow();
  await expect(
    readRegistry(work(), async () => json({ ...snapshot, agents: [{ id, disabled: false }] })),
  ).rejects.toThrow();
  await expect(
    readRegistry(
      work(),
      async () =>
        new Response("x".repeat(131073), { headers: { "content-type": "application/json" } }),
    ),
  ).rejects.toThrow();
});

test("issue accepts only a matching HTTPS fragment link and sends no authored Origin", async () => {
  const task = work();
  const request: typeof fetch = async (input, init) => {
    expect(input).toBe("/api/admin/registry/links");
    expect(init).toMatchObject({
      method: "POST",
      mode: "same-origin",
      cache: "no-store",
      redirect: "error",
      body: "{}",
    });
    expect(init?.headers).toEqual({ "Content-Type": "application/json" });
    return json({ id, expiresAt: 2, url: "https://agents.example.test/connect#" + "A".repeat(43) });
  };
  expect((await issueRegistryLink(task, request)).id).toBe(id);
  await expect(
    issueRegistryLink(work(), async () =>
      json({ id, expiresAt: 2, url: "https://agents.example.test/connect?token=x" }),
    ),
  ).rejects.toThrow();
});

test("rejects duplicate identities in either registry list", async () => {
  await expect(
    readRegistry(work(), async () =>
      json({ ...snapshot, links: [snapshot.links[0], snapshot.links[0]] }),
    ),
  ).rejects.toThrow();
  const agent = { id, createdAt: 1, disabled: false, online: false };
  await expect(
    readRegistry(work(), async () => json({ ...snapshot, links: [], agents: [agent, agent] })),
  ).rejects.toThrow();
});

test("rejects a valid oversized streaming JSON response", async () => {
  const valid = JSON.stringify(snapshot) + " ".repeat(128 * 1024);
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let offset = 0; offset < valid.length; offset += 4096)
        controller.enqueue(new TextEncoder().encode(valid.slice(offset, offset + 4096)));
      controller.close();
    },
  });
  await expect(
    readRegistry(
      work(),
      async () => new Response(stream, { headers: { "content-type": "application/json" } }),
    ),
  ).rejects.toThrow("Oversized");
});

test("aborted and expired requests reject, including a late response body", async () => {
  let release: (response: Response) => void = () => undefined;
  const late = new Promise<Response>((resolve) => {
    release = resolve;
  });
  const task = work();
  const pending = readRegistry(task, async () => late);
  task.controller.abort();
  await expect(pending).rejects.toThrow();
  let cancelled = false;
  release(
    new Response(
      new ReadableStream({
        cancel() {
          cancelled = true;
        },
      }),
      { headers: { "content-type": "application/json" } },
    ),
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(cancelled).toBe(true);

  const expired = { ...work(), deadline: performance.now() + 10 };
  await expect(
    readRegistry(expired, async () => new Promise<Response>(() => undefined)),
  ).rejects.toThrow();
  const streaming = { ...work(), deadline: performance.now() + 10 };
  await expect(
    readRegistry(
      streaming,
      async () =>
        new Response(new ReadableStream(), { headers: { "content-type": "application/json" } }),
    ),
  ).rejects.toThrow();
});

test("cancelling a streaming request remains safe after lifecycle clears its reader", async () => {
  const task = work();
  const pending = readRegistry(
    task,
    async () =>
      new Response(new ReadableStream<Uint8Array>(), {
        headers: { "content-type": "application/json" },
      }),
  );
  await vi.waitFor(() => expect(task.reader).not.toBeNull());
  task.reader = null;
  task.controller.abort();
  await expect(pending).rejects.toThrow("Expired");
});

test("issue rejects bare query delimiters, admin host, and IP literals", async () => {
  for (const host of [
    "agents.example.test/connect?",
    `${globalThis.location.hostname}/connect`,
    "127.0.0.1/connect",
    "[::1]/connect",
  ]) {
    await expect(
      issueRegistryLink(work(), async () =>
        json({ id, expiresAt: 2, url: `https://${host}#${"A".repeat(43)}` }),
      ),
    ).rejects.toThrow();
  }
});
