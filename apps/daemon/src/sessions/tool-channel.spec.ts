import type WebSocket from "ws";
import { expect, test } from "vite-plus/test";
import { randomUUID as uuid } from "node:crypto";
import { ToolChannel } from "./tool-channel";

test("correlates out-of-order replies only to their owners and cancels without replay", async () => {
  const messages: string[] = [],
    socket = {
      readyState: 1,
      OPEN: 1,
      bufferedAmount: 0,
      send: (s: string) => messages.push(s),
    } as unknown as WebSocket;
  const live = new AbortController(),
    turn = new AbortController();
  const channel = new ToolChannel(socket, live.signal);
  const owner = {
    daemonId: uuid(),
    generation: 1,
    instanceId: uuid(),
    conversationId: uuid(),
    environmentRevision: 1,
    turnId: uuid(),
  };
  const call = () =>
    channel.request(
      {
        method: "mcp.call",
        params: {
          owner,
          session: { bindingId: uuid(), sessionId: "session" },
          catalogId: uuid(),
          handle: uuid(),
          arguments: {},
        },
      },
      turn.signal,
    );
  const a = call(),
    b = call();
  const respond = (i: number, actor = owner) =>
    channel.receive(
      JSON.stringify({
        jsonrpc: "2.0",
        id: JSON.parse(messages[i]).id,
        result: {
          owner: actor,
          value: { kind: "result", content: [{ type: "text", text: String(i) }] },
        },
      }),
    );
  respond(0, { ...owner, instanceId: uuid() });
  respond(1);
  respond(0);
  expect(await a).toMatchObject({ content: [{ text: "0" }] });
  expect(await b).toMatchObject({ content: [{ text: "1" }] });
  const pending = call();
  turn.abort();
  expect(await pending).toMatchObject({ reason: "uncertain" });
  expect(JSON.parse(messages[3])).toMatchObject({
    method: "mcp.cancel",
    params: { requestId: JSON.parse(messages[2]).id },
  });
  const waiting = channel.request(
    { method: "mcp.list", params: { owner, catalogId: uuid(), offset: 0 } },
    new AbortController().signal,
  );
  live.abort();
  respond(4);
  expect(await waiting).toMatchObject({ reason: "unavailable" });
  expect(messages).toHaveLength(5);
});
