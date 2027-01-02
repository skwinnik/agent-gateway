import { expect, test, vi } from "vite-plus/test";
import { DaemonNotFound, ManagementError } from "../client";
import { daemonFixtures, runtimeFixtures } from "./fixtures";
import { createSession } from "./session";
import { chatFixture } from "./chat";

test("writes stay in one session and missing operations fail locally", async () => {
  const { online } = daemonFixtures();
  const scenario = { daemons: [online] };
  const { client } = createSession(scenario);
  const updated = vi.fn();
  client.watch(updated, vi.fn());
  await client.delete(online.daemonId);
  expect(updated).toHaveBeenLastCalledWith([]);
  await expect(client.detail(online.daemonId)).rejects.toBeInstanceOf(DaemonNotFound);
  const record = await client.create({ name: "Host", mode: "run" });
  expect(await client.detail(record.daemonId)).toMatchObject({ name: "Host", state: "pending" });
  expect(await createSession(scenario).client.list()).toEqual({ daemons: [online] });
  await expect(client.deleteAgent("missing")).rejects.toBeInstanceOf(ManagementError);
  await expect(client.deleteAgent("missing")).rejects.toThrow("deleteAgent");
});

test("connecting holds the initial snapshot and interrupts an established stream", () => {
  const session = createSession({ daemons: [daemonFixtures().online] }, "Connecting");
  const receive = vi.fn();
  const failed = vi.fn();
  session.client.watch(receive, failed);
  expect(receive).not.toHaveBeenCalled();
  expect(failed).not.toHaveBeenCalled();
  session.connect("Connected");
  session.connect("Connecting");
  expect(failed).toHaveBeenCalledOnce();
  session.connect("Connected");
  expect(receive).toHaveBeenCalledTimes(2);
  expect(receive.mock.calls[0]).toEqual(receive.mock.calls[1]);
});

test("requests wait for a connection and respect abort and teardown", async () => {
  const session = createSession({}, "Connecting");
  const controller = new AbortController();
  const request = session.client.worktreeGateway(controller.signal);
  controller.abort();
  await expect(request).rejects.toMatchObject({ name: "AbortError" });
  const list = session.client.list();
  session.connect("Connected");
  expect(await list).toEqual({ daemons: [] });
  session.connect("Connecting");
  const blocked = session.client.list();
  session.close();
  await expect(blocked).rejects.toMatchObject({ name: "AbortError" });
});

test("both subscriptions release callbacks and disconnected requests fail", async () => {
  const session = createSession({}, "Connecting");
  const failed = vi.fn();
  const records = vi.fn();
  const stop = session.client.watch(records, failed);
  const stopChat = session.client.watchConversation("id", vi.fn(), failed);
  expect(records).not.toHaveBeenCalled();
  session.connect("Disconnected");
  expect(failed).toHaveBeenCalledTimes(2);
  await expect(session.client.list()).rejects.toThrow("disconnected");
  stop();
  stopChat();
  session.connect("Connected");
  expect(records).not.toHaveBeenCalled();
  expect(failed).toHaveBeenCalledTimes(2);
});

test("streaming pauses offline and cannot publish after leaving a chat", () => {
  vi.useFakeTimers();
  try {
    const chat = chatFixture("running");
    const session = createSession({ chat, replyChunks: [" one", " two", " three"] });
    const receive = vi.fn();
    const failed = vi.fn();
    const stop = session.client.watchConversation(chat.conversationId, receive, failed);
    vi.advanceTimersByTime(450);
    const first = receive.mock.calls[1][0];
    expect(first.conversation.messages.at(-1).text).toMatch(/ one$/);
    session.connect("Disconnected");
    vi.advanceTimersByTime(1000);
    expect(failed).toHaveBeenCalledOnce();
    expect(receive).toHaveBeenCalledTimes(2);
    session.connect("Connected");
    expect(receive).toHaveBeenLastCalledWith(first);
    stop();
    vi.advanceTimersByTime(1000);
    expect(receive).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

test("a pending rotation stays pending across reconnect and never reaches the responder", async () => {
  const rotateManagedToken = vi.fn();
  const session = createSession({
    pending: "rotateManagedToken",
    responses: { rotateManagedToken },
  });
  const result = session.client.rotateManagedToken("child", 1, 1);
  session.connect("Connecting");
  session.connect("Connected");
  session.close();
  await expect(result).rejects.toMatchObject({ name: "AbortError" });
  expect(rotateManagedToken).not.toHaveBeenCalled();
});

test("runtime checks stay local and pending checks never replay after reconnection", async () => {
  const { online } = daemonFixtures();
  const data = { daemons: [online], runtimes: runtimeFixtures() };
  const { client } = createSession(data);
  const check = (runtimeId: string) =>
    client.runtimes(online.daemonId, "runtimes.check", { runtimeId });
  await expect(check("review")).rejects.toMatchObject({ code: "protocol_error" });
  await expect(check("local")).resolves.toMatchObject({ runtimeId: "local" });
  expect(
    (await client.runtimes(online.daemonId, "runtimes.list", {})).runtimes[2].lastCheck,
  ).toEqual({ status: "passed", instructionModes: ["append", "replace"] });
  const session = createSession({ ...data, pending: "runtimes.check" });
  const request = session.client.runtimes(online.daemonId, "runtimes.check", {
    runtimeId: "local",
  });
  session.connect("Disconnected");
  await expect(request).rejects.toThrow("disconnected");
  session.connect("Connected");
  expect((await session.client.runtimes(online.daemonId, "runtimes.list", {})).runtimes).toEqual(
    runtimeFixtures(),
  );
});

import { debugFixture } from "./debug";
import { debugEvent } from "../debug-contract";
test.each([
  "waiting",
  "external",
  "telegram",
  "pi",
  "override",
  "partial",
  "interrupted",
  "reconnected",
  "unavailable",
] as const)("Debug story %s stays local and releases its viewer", (state) => {
  const chat = chatFixture("stopped");
  const session = createSession({ chat, debug: debugFixture(state) });
  const receive = vi.fn((e: unknown) => debugEvent.parse(e)),
    lost = vi.fn();
  const stop = session.client.watchDebug(chat.conversationId, receive, lost);
  expect(receive).toHaveBeenCalled();
  expect(lost).toHaveBeenCalledTimes(state === "interrupted" || state === "reconnected" ? 1 : 0);
  stop();
  receive.mockClear();
  session.connect("Disconnected");
  session.connect("Connected");
  expect(receive).not.toHaveBeenCalled();
  session.close();
});
