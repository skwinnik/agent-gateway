import { expect, test } from "vite-plus/test";
import { codes, loopbackCertificate, request, response, subprotocol } from "./index";

test("local certificate names are isolated by loopback host and WSS port", () => {
  expect(loopbackCertificate(new URL("wss://localhost/ws"))).toBe("loopback-localhost-443.pem");
  expect(loopbackCertificate(new URL("wss://[::1]:8443/ws"))).toBe("loopback-ipv6-8443.pem");
  expect(loopbackCertificate(new URL("wss://127.0.0.1:8444/ws?x=1"))).toBe(
    "loopback-127.0.0.1-8444.pem",
  );
  for (const url of [
    "ws://localhost",
    "wss://127.0.0.1.example.org",
    "wss://localhost.example.org",
    "wss://192.168.1.1",
  ])
    expect(loopbackCertificate(new URL(url))).toBeUndefined();
});

const daemonId = crypto.randomUUID();
const key = "dk_" + "a".repeat(43);
const token = "st_" + "b".repeat(43);
const envelope = { jsonrpc: "2.0", id: 1 };
const auth = { ...envelope, method: "daemon.auth", params: { daemonId, key } };
const register = {
  ...envelope,
  method: "daemon.register",
  params: { version: "0.1.0", os: "linux" },
};
const enroll = { ...envelope, method: "daemon.enroll", params: { token } };
test("v1 requests and responses round trip", () => {
  expect(subprotocol).toBe("agent-gateway.v1");
  for (const sample of [
    auth,
    register,
    { ...register, params: { ...register.params, version: "0.2.4-canary.42" } },
    enroll,
    { ...enroll, id: "renew", params: { token, expectedDaemonId: daemonId } },
  ]) {
    expect(request.parse(JSON.parse(JSON.stringify(sample)))).toEqual(sample);
  }
  for (const reply of [
    { ...envelope, result: { daemonId, key } },
    { ...envelope, result: { daemonId } },
    { ...envelope, id: null, error: { code: codes.protocol, message: "protocol" } },
  ]) {
    expect(response.parse(JSON.parse(JSON.stringify(reply)))).toEqual(reply);
  }
});
test("rejects malformed or incompatible envelopes, identities and credentials", () => {
  for (const invalid of [
    ...[null, -1, 2.1, "", {}, undefined].map((id) => ({ ...auth, id })),
    { ...auth, jsonrpc: "1.0" },
    { ...auth, method: "daemon.auth.v2" },
    { ...auth, params: { daemonId: "other", key } },
    { ...auth, params: { daemonId, key: token } },
    { ...enroll, params: { token: key } },
    { ...enroll, params: { token, expectedDaemonId: "" } },
    { ...register, params: { ...register.params, daemonId } },
    { ...register, params: { ...register.params, version: "1".repeat(65) } },
    { ...register, params: { os: 1 } },
  ])
    expect(request.safeParse(invalid).success).toBe(false);
  expect(response.safeParse({ ...envelope, result: { daemonId, token } }).success).toBe(false);
  expect(
    response.safeParse({ ...envelope, error: { code: 1, message: "unrecognized" } }).success,
  ).toBe(false);
});
