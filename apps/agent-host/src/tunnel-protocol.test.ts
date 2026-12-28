import { expect, test } from "vite-plus/test";
import { createRootProtocol } from "./tunnel-protocol.ts";

// Independent wire expectations: microsoft/agent-host-protocol
// 47e5e83367002182b13cbd5acb6587790edda77a, common/commands.ts and channels-root/state.ts.
const params = {
  channel: "ahp-root://",
  protocolVersions: ["0.3.0"],
  clientId: "fixture",
  initialSubscriptions: ["ahp-root://"],
};
const request = (id: string | number, method: string, value: unknown) =>
  JSON.stringify({ jsonrpc: "2.0", id, method, params: value });

test("root initialization and ping echo IDs without advertising execution", () => {
  const protocol = createRootProtocol();
  expect(protocol.receive(request(0, "ping", { channel: "ahp-root://" }))).toEqual({
    response: { jsonrpc: "2.0", id: 0, result: null },
    ping: true,
  });
  expect(protocol.receive(request("init", "initialize", params))).toEqual({
    initialized: true,
    response: {
      jsonrpc: "2.0",
      id: "init",
      result: {
        protocolVersion: "0.3.0",
        serverSeq: 0,
        snapshots: [{ resource: "ahp-root://", state: { agents: [] }, fromSeq: 0 }],
      },
    },
  });
  expect(protocol.receive(request(2, "ping", { channel: "ahp-root://" }))).toMatchObject({
    ping: true,
    response: { id: 2, result: null },
  });
  expect(protocol.receive(request(3, "reconnect", {}))).toMatchObject({
    response: { id: 3, error: { code: -32601 } },
  });
});

test("optional subscription omission is standard, unsupported offers and invalid params cannot initialize", () => {
  expect(
    createRootProtocol().receive(
      request(1, "initialize", {
        channel: "ahp-root://",
        protocolVersions: ["0.3.0"],
        clientId: "fixture",
        _meta: { future: true },
      }),
    ),
  ).toMatchObject({ initialized: true });
  expect(
    createRootProtocol().receive(
      request(1, "initialize", { ...params, protocolVersions: ["0.2.0"] }),
    ),
  ).toMatchObject({
    fatal: true,
    response: { error: { code: -32005, data: { supportedVersions: ["0.3.0"] } } },
  });
  for (const invalid of [
    null,
    {},
    { ...params, clientId: "" },
    { ...params, protocolVersions: [3] },
    { ...params, initialSubscriptions: [42] },
    { ...params, channel: "session://" },
  ]) {
    expect(createRootProtocol().receive(request(1, "initialize", invalid))).toMatchObject({
      response: { error: { code: -32602 } },
    });
  }
  expect(createRootProtocol().receive(request(1, "ping", {}))).toMatchObject({
    response: { error: { code: -32602 } },
  });
});

test("malformed envelopes, duplicate initialization and unsolicited responses are fatal", () => {
  for (const text of [
    "{",
    "[]",
    "null",
    "{}",
    '{"jsonrpc":"2.0","id":null,"method":"ping"}',
    '{"jsonrpc":"2.0","id":1,"result":null}',
    '{"jsonrpc":"2.0","method":"ping","result":null}',
  ]) {
    expect(createRootProtocol().receive(text)).toEqual({ fatal: true });
  }
  const protocol = createRootProtocol();
  protocol.receive(request(1, "initialize", params));
  expect(protocol.receive(request(2, "initialize", params))).toMatchObject({ fatal: true });
  expect(
    protocol.receive(JSON.stringify({ jsonrpc: "2.0", method: "optional/future", params: {} })),
  ).toEqual({});
});
