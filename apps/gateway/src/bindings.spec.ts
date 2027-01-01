import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { RuntimeError, type RuntimeResult } from "@agent-gateway/protocol";
import { Bindings } from "./bindings";
import { Daemons, type Registration } from "./daemons";
import type { RemoteCall } from "./remote";
import { Store } from "./store";

function deferred() {
  let resolve!: (value: RuntimeResult) => void;
  const promise = new Promise<RuntimeResult>((finish) => {
    resolve = finish;
  });
  return { promise, resolve };
}
const revision = "c".repeat(64);
const runtimeId = "work";
const present = {
  revision,
  runtimes: [
    {
      runtimeId,
      command: "tool",
      lastCheck: { status: "failed" as const, code: "auth_required" as const },
    },
  ],
};
const missing = { revision, runtimes: [] };
const remote = vi.fn<RemoteCall>();
let store: Store;
let bindings: Bindings;
let registration: Registration;
let first: string, second: string;
const input = (daemonId: string) => ({ daemonId, runtimeId, name: "A", workspace: "/app" });

beforeEach(() => {
  store = new Store(":memory:");
  first = store.create("Studio").daemonId;
  second = store.create("Studio").daemonId;
  registration = { os: "linux", version: "1" };
  remote.mockReset().mockResolvedValue(present);
  bindings = new Bindings(
    new Daemons(store, "wss://host", () => registration),
    store.history,
    remote,
  );
});
afterEach(() => store.close());

test("only list the chosen host, regardless of last check", async () => {
  const a = await bindings.create(input(second));
  await bindings.edit(a.agentId, { name: "B" });
  expect(remote).toHaveBeenCalledExactlyOnceWith(second, "runtimes.list", {});
  remote.mockRejectedValueOnce(new RuntimeError("unsupported_daemon"));
  await expect(bindings.edit(a.agentId, input(first))).rejects.toMatchObject({
    code: "unsupported_daemon",
  });
  expect(store.history.agent(a.agentId).daemonId).toBe(second);
});

test("obsolete registrations and superseded observations cannot validate a binding", async () => {
  const old = deferred();
  remote.mockReturnValueOnce(old.promise);
  const create = bindings.create(input(first));
  registration = { ...registration };
  old.resolve(present);
  await expect(create).rejects.toMatchObject({ code: "daemon_unavailable" });
  const late = deferred();
  remote.mockReturnValueOnce(late.promise);
  const list = bindings.runtime(first, "runtimes.list", {});
  const agent = await bindings.create(input(first));
  late.resolve(missing);
  await expect(list).rejects.toMatchObject({ code: "stale_revision" });
  expect(store.history.agents()).toEqual([agent]);
});

test("only observed loss locks chats, and recreation requires explicit repair", async () => {
  const a = await bindings.create(input(first));
  const b = await bindings.create(input(second));
  const c = store.history.createAgent({ ...input(first), runtimeId: "other" });
  const chat = store.history.createConversation(a.agentId);
  remote.mockResolvedValueOnce({
    ...present,
    revision: "d".repeat(64),
    runtimes: [...present.runtimes, { runtimeId: "other", command: "tool" }],
  });
  await bindings.runtime(first, "runtimes.list", {});
  expect(store.history.conversation(chat.conversationId).canSend).toBe(true);
  remote.mockResolvedValueOnce({ ...missing, runtimes: [{ runtimeId: "other", command: "tool" }] });
  await bindings.runtime(first, "runtimes.list", {});
  expect(store.history.agent(b.agentId)).toEqual(b);
  expect(store.history.agent(c.agentId)).toEqual(c);
  await bindings.runtime(first, "runtimes.list", {});
  expect(store.history.agent(a.agentId).available).toBe(false);
  expect(await bindings.edit(a.agentId, input(first))).toMatchObject({
    available: true,
    environmentRevision: 2,
  });
  expect(store.history.conversation(chat.conversationId).readOnlyReason).toBe("runtime_deleted");
  expect(store.history.createConversation(a.agentId).canSend).toBe(true);
});

test("incomplete or failed reads and uncertain removal leave permissions intact", async () => {
  const a = await bindings.create(input(first));
  remote
    .mockResolvedValueOnce({ runtimeId, revision })
    .mockRejectedValueOnce(new RuntimeError("timeout"))
    .mockRejectedValueOnce(new RuntimeError("outcome_unknown"));
  for (const method of ["runtimes.list", "runtimes.list", "runtimes.remove"] as const)
    await expect(bindings.runtime(first, method, { runtimeId, revision })).rejects.toThrow();
  expect(store.history.agent(a.agentId)).toEqual(a);
  expect(remote).toHaveBeenCalledTimes(4);
});

test("a confirmed removal invalidates both agents or rolls back and recovers on a later list", async () => {
  const a = await bindings.create(input(first));
  const b = await bindings.create(input(first));
  const chat = store.history.createConversation(a.agentId);
  const invalidate = store.history.invalidate.bind(store.history);
  vi.spyOn(store.history, "invalidate")
    .mockImplementationOnce(invalidate)
    .mockImplementationOnce(() => {
      throw Error("disk");
    });
  remote.mockResolvedValueOnce({ runtimeId, revision }).mockResolvedValueOnce(missing);
  await expect(bindings.runtime(first, "runtimes.remove", { runtimeId, revision })).rejects.toThrow(
    "disk",
  );
  expect(store.history.agent(b.agentId).available).toBe(true);
  expect(store.history.conversation(chat.conversationId)).toEqual(chat);
  await bindings.runtime(first, "runtimes.list", {});
  expect(store.history.agents().every((a) => !a.available)).toBe(true);
  expect(remote.mock.calls.filter((call) => call[1] === "runtimes.remove")).toHaveLength(1);
});

test("removal waits for an in-flight binding edit, then locks the committed binding", async () => {
  const a = await bindings.create(input(second));
  const pending = deferred();
  remote.mockReturnValueOnce(pending.promise).mockResolvedValueOnce({ runtimeId, revision });
  const edit = bindings.edit(a.agentId, input(first));
  const removal = bindings.runtime(first, "runtimes.remove", { runtimeId, revision });
  expect(remote).toHaveBeenCalledTimes(2);
  pending.resolve(present);
  await edit;
  await removal;
  expect(store.history.agent(a.agentId)).toMatchObject({ daemonId: first, available: false });
  expect(remote).toHaveBeenCalledTimes(3);
});

test("a legacy list reconciles editable pi but preserves Pi chats across downgrade", async () => {
  const builtin = {
    runtimeId: "builtin:pi" as const,
    builtin: true as const,
    workspaceRoot: "/private/pi",
  };
  registration = { ...registration, assistants: true };
  const mixed = { revision, runtimes: [builtin, { runtimeId: "pi", command: "external" }] };
  remote.mockResolvedValueOnce(mixed);
  expect(await bindings.runtime(first, "runtimes.list", {})).toEqual(mixed);
  const { providerId } = store.providers.create({
    name: "Local",
    baseUrl: "http://localhost/v1",
    auth: { mode: "none" },
  });
  const pi = store.history.createAgent(
    {
      name: "Pi",
      daemonId: first,
      runtimeId: builtin.runtimeId,
      modelSelection: { providerId, keyId: null, model: "chat" },
    },
    builtin.workspaceRoot,
  );
  const external = store.history.createAgent({ ...input(first), runtimeId: "pi" });
  const chat = store.history.createConversation(pi.agentId);
  registration = { os: "linux", version: "legacy" };
  remote.mockResolvedValue(missing);
  await bindings.runtime(first, "runtimes.list", {});
  expect(store.history.agent(external.agentId).available).toBe(false);
  expect(store.history.conversation(chat.conversationId).canSend).toBe(true);
  registration = { ...registration, assistants: true };
  await bindings.runtime(first, "runtimes.list", {});
  expect(store.history.conversation(chat.conversationId).canSend).toBe(false);
});
