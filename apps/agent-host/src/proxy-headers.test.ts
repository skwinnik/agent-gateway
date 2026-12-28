import { expect, test } from "vite-plus/test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  loadProxyHeaderConfig,
  parseProxyHeaderConfig,
  proxyHeadersForRequest,
} from "./proxy-headers.ts";

const origin = "https://enroll.example";
const config = (headers: Record<string, string>, selectedOrigin = origin): string =>
  JSON.stringify({ gateway: { origin: selectedOrigin, httpHeaders: headers } });
const secret = "synthetic-private-proxy-value";

test("optional JSON config resolves environment references and bounds exact request origins", () => {
  expect(loadProxyHeaderConfig({})).toBeUndefined();
  const parsed = parseProxyHeaderConfig(config({ "CF-Access-Client-Id": "${CLIENT_ID}" }), {
    CLIENT_ID: secret,
  });
  expect(proxyHeadersForRequest(parsed, `${origin}/api/agent/register`)).toEqual({
    "CF-Access-Client-Id": secret,
  });
  expect(proxyHeadersForRequest(parsed, `${origin}:443/api/agent/events`, origin)).toEqual({
    "CF-Access-Client-Id": secret,
  });
  for (const attempt of [
    `${origin}/api/agent/tunnel`,
    `${origin}/api/agent/tunnel`, // reconnect
    `${origin}/api/agent/events`,
    `${origin}/api/agent/events`, // retry
  ]) {
    expect(proxyHeadersForRequest(parsed, attempt, origin)).toEqual({
      "CF-Access-Client-Id": secret,
    });
  }
  for (const url of [
    "https://other.example/api/agent/events",
    "http://enroll.example/api/agent/events",
    "https://enroll.example:444/api/agent/events",
    "https://user@enroll.example/api/agent/events",
  ])
    expect(() => proxyHeadersForRequest(parsed, url, origin)).toThrow();
  expect(() =>
    proxyHeadersForRequest(parsed, `${origin}/api/agent/events`, "https://other.example"),
  ).toThrow();
  expect(proxyHeadersForRequest(parsed, `${origin}/api/agent/events`, origin)).not.toBe(
    parsed.httpHeaders,
  );
  expect(proxyHeadersForRequest(parseProxyHeaderConfig(config({}), {}), `${origin}/`)).toEqual({});
});

test("local config file is optional, bounded and never accepts literal values", () => {
  const dir = mkdtempSync(join(tmpdir(), "host-proxy-config-"));
  const file = join(dir, "config.json");
  try {
    writeFileSync(file, config({ "CF-Access-Client-Secret": "${CLIENT_SECRET}" }));
    expect(
      loadProxyHeaderConfig({ AGENT_HOST_CONFIG_FILE: file, CLIENT_SECRET: secret })?.httpHeaders,
    ).toEqual({ "CF-Access-Client-Secret": secret });
    expect(() => loadProxyHeaderConfig({ AGENT_HOST_CONFIG_FILE: file })).toThrowError(
      "Invalid Agent Host header configuration",
    );
    writeFileSync(file, "x".repeat(8193));
    expect(() => loadProxyHeaderConfig({ AGENT_HOST_CONFIG_FILE: file })).toThrow();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("strict configuration rejects duplicates, extras, missing references and reserved names", () => {
  const cases = [
    config({ Foo: secret }),
    config({ Foo: "${MISSING}" }),
    config({ Foo: "${EMPTY}" }),
    config({ Foo: "${BAD}" }),
    config({ Host: "${CLIENT_ID}" }),
    config({ "sIgNaTuRe-InPuT": "${CLIENT_ID}" }),
    config({ "Content-Digest": "${CLIENT_ID}" }),
    config({ "Content-Length": "${CLIENT_ID}" }),
    config({ "Transfer-Encoding": "${CLIENT_ID}" }),
    config({ Connection: "${CLIENT_ID}" }),
    config({ Upgrade: "${CLIENT_ID}" }),
    config({ "Sec-WebSocket-Key": "${CLIENT_ID}" }),
    config({ "Bad Name": "${CLIENT_ID}" }),
    config({ Foo: "${CLIENT_ID}", foo: "${CLIENT_ID}" }),
    config({ Foo: "${CLIENT_ID}" }, "https://enroll.example:443"),
    '{"gateway":{"origin":"https://enroll.example","httpHeaders":{},"httpHeaders":{}}}',
    '{"gateway":{"origin":"https://enroll.example","httpHeaders":{},"extra":"x"}}',
    '{"gateway":{"origin":"https://enroll.example","httpHeaders":{"Foo":42}}}',
  ];
  for (const candidate of cases) {
    expect(() =>
      parseProxyHeaderConfig(candidate, {
        CLIENT_ID: secret,
        EMPTY: "",
        BAD: "line\r\nbreak",
      }),
    ).toThrowError("Invalid Agent Host header configuration");
  }
});
