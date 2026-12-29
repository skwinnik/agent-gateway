import { afterEach, expect, test, vi } from "vite-plus/test";
import WebSocket from "ws";
import { once } from "node:events";
import { verify, X509Certificate } from "node:crypto";
import { TLSSocket } from "node:tls";
import { runTunnelConnection, classifyClose, classifyUpgrade } from "./tunnel-connection.ts";
import { prepareTunnelRequest } from "./signed-request.ts";
import { initFrame, loopback, savedTunnelIdentity, tunnelPeer } from "./tunnel.test-helper.ts";
import type { TunnelFailure } from "./tunnel-types.ts";

afterEach(() => vi.useRealTimers());
const origin = "https://enroll.example";

test("real signed WSS has one handshake owner, exact authority and fresh scoped proof", async () => {
  const saved = await savedTunnelIdentity();
  const headers: string[][] = [];
  const replies: unknown[] = [];
  const peer = await tunnelPeer((ws, req) => {
    expect(req.url).toBe("/api/agent/tunnel");
    expect(req.headers.host).toBe("enroll.example");
    expect(req.socket instanceof TLSSocket && req.socket.servername).toBe("enroll.example");
    const input = req.headers["signature-input"];
    const signature = req.headers.signature;
    if (typeof input !== "string" || !input.startsWith("agent=") || typeof signature !== "string")
      throw new Error("Missing fixture proof");
    const encoded = /^agent=:([A-Za-z0-9+/]+={0,2}):$/.exec(signature);
    if (!encoded) throw new Error("Malformed fixture proof");
    // Independent RFC 9421 verification over the actual received request.
    const base = `"@method": ${req.method}\n"@authority": ${req.headers.host}\n"@path": ${req.url}\n"@signature-params": ${input.slice(6)}`;
    expect(
      verify(
        "sha256",
        Buffer.from(base),
        { key: new X509Certificate(saved.certificatePem).publicKey, dsaEncoding: "ieee-p1363" },
        Buffer.from(encoded[1], "base64"),
      ),
    ).toBe(true);
    headers.push(req.rawHeaders);
    ws.on("message", (data) => {
      const value: unknown = JSON.parse(Buffer.isBuffer(data) ? data.toString("utf8") : "null");
      replies.push(value);
      if (replies.length % 2 === 1) ws.send(initFrame);
      else ws.close(4001);
    });
    ws.send(
      JSON.stringify({ jsonrpc: "2.0", id: 7, method: "ping", params: { channel: "ahp-root://" } }),
    );
  });
  try {
    for (let i = 0; i < 2; i++) {
      const phases: string[] = [];
      expect(
        await runTunnelConnection(
          {
            stateDir: saved.stateDir,
            origin,
            proxyConfig: { origin, httpHeaders: { "x-fixture": "synthetic-private-value" } },
          },
          new AbortController().signal,
          { phase: (phase) => phases.push(phase), failed() {} },
          { tcpPort: peer.port, ca: peer.ca, lookup: loopback },
        ),
      ).toEqual({ retry: false, reason: "superseded" });
      expect(phases).toEqual(["initializing", "ready", "closing"]);
    }
    for (const fields of headers) {
      const names = fields
        .filter((_value, index) => index % 2 === 0)
        .map((value) => value.toLowerCase());
      expect(new Set(names).size).toBe(names.length);
      expect(fields).toContain("synthetic-private-value");
    }
    const proof = (fields: string[]) =>
      fields[fields.findIndex((value) => value.toLowerCase() === "signature-input") + 1];
    expect(proof(headers[0])).not.toBe(proof(headers[1]));
    expect(replies[0]).toEqual({ jsonrpc: "2.0", id: 7, result: null });
    expect(replies[1]).toEqual({
      jsonrpc: "2.0",
      id: "init-fixture",
      result: {
        protocolVersion: "0.3.0",
        serverSeq: 0,
        snapshots: [{ resource: "ahp-root://", state: { agents: [] }, fromSeq: 0 }],
      },
    });
    expect(JSON.stringify(replies)).not.toContain("synthetic-private-value");
  } finally {
    await peer.close();
    saved.cleanup();
  }
}, 15_000);

test.each([301, 302, 401, 403, 407, 429, 500, 503])(
  "HTTP %i is classified without redirect or response-body logging",
  async (status) => {
    const saved = await savedTunnelIdentity();
    const peer = await tunnelPeer();
    let requests = 0;
    peer.server.on("upgrade", (_req, socket) => {
      requests++;
      socket.end(
        `HTTP/1.1 ${status} Denied\r\nLocation: https://wrong.example/secret\r\nContent-Length: 0\r\n\r\n`,
      );
    });
    try {
      const result = await runTunnelConnection(
        { stateDir: saved.stateDir, origin },
        new AbortController().signal,
        { phase() {}, failed() {} },
        { tcpPort: peer.port, lookup: loopback, ca: peer.ca },
      );
      expect(result).toEqual(classifyUpgrade(status));
      expect(requests).toBe(1);
    } finally {
      await peer.close();
      saved.cleanup();
    }
  },
);

test("untrusted TLS is terminal and never reaches upgrade", async () => {
  const saved = await savedTunnelIdentity();
  const peer = await tunnelPeer(() => {
    throw new Error("Untrusted upgrade");
  });
  try {
    expect(
      await runTunnelConnection(
        { stateDir: saved.stateDir, origin },
        new AbortController().signal,
        { phase() {}, failed() {} },
        { tcpPort: peer.port, lookup: loopback },
      ),
    ).toEqual({ retry: false, reason: "trust" });
  } finally {
    await peer.close();
    saved.cleanup();
  }
});

test.each([4001, 4003, 1002, 1008, 1011])(
  "remote close %i has deterministic recovery",
  async (code) => {
    const saved = await savedTunnelIdentity();
    const peer = await tunnelPeer((ws) => ws.close(code));
    try {
      expect(
        await runTunnelConnection(
          { stateDir: saved.stateDir, origin },
          new AbortController().signal,
          { phase() {}, failed() {} },
          { tcpPort: peer.port, lookup: loopback, ca: peer.ca },
        ),
      ).toEqual(classifyClose(code));
    } finally {
      await peer.close();
      saved.cleanup();
    }
  },
);

test("final generated headers count toward the complete 8 KiB budget", async () => {
  const saved = await savedTunnelIdentity();
  const prepared = await prepareTunnelRequest({
    stateDir: saved.stateDir,
    requestUrl: `${origin}/api/agent/tunnel`,
  });
  expect(prepared.headers.connection).toBeUndefined();
  const signedSize =
    2 +
    Object.entries(prepared.headers).reduce(
      (sum, [name, value]) => sum + Buffer.byteLength(name) + Buffer.byteLength(value) + 4,
      0,
    );
  const fields = { ...prepared.headers, "x-fill": "x".repeat(8150 - signedSize - 10) };
  const peer = await tunnelPeer(() => {
    throw new Error("Oversized request sent");
  });
  try {
    expect(
      await runTunnelConnection(
        { stateDir: saved.stateDir, origin },
        new AbortController().signal,
        { phase() {}, failed() {} },
        {
          tcpPort: peer.port,
          lookup: loopback,
          ca: peer.ca,
          prepare: async () => ({ ...prepared, headers: fields }),
        },
      ),
    ).toEqual({ retry: false, reason: "configuration" });
  } finally {
    await peer.close();
    saved.cleanup();
  }
});

test("total deadline invalidates late asynchronous preparation and DNS callbacks", async () => {
  const saved = await savedTunnelIdentity();
  const prepared = await prepareTunnelRequest({
    stateDir: saved.stateDir,
    requestUrl: `${origin}/api/agent/tunnel`,
  });
  vi.useFakeTimers();
  const failures: TunnelFailure[] = [];
  let complete: (value: typeof prepared) => void = () => {};
  const prepare = () =>
    new Promise<typeof prepared>((resolve) => {
      complete = resolve;
    });
  const result = runTunnelConnection(
    { stateDir: saved.stateDir, origin },
    new AbortController().signal,
    {
      phase() {
        throw new Error("Late phase");
      },
      failed: (failure) => failures.push(failure),
    },
    { prepare },
  );
  await vi.advanceTimersByTimeAsync(5000);
  expect(await result).toEqual({ retry: true, reason: "dial-timeout" });
  complete(prepared);
  await vi.advanceTimersByTimeAsync(1);
  expect(failures).toHaveLength(1);
  expect(vi.getTimerCount()).toBe(0);
  saved.cleanup();
});

test.each(["binary", "batch", "malformed", "oversized", "rate", "version"])(
  "bounded protocol rejects %s without readiness",
  async (kind) => {
    const saved = await savedTunnelIdentity();
    const peer = await tunnelPeer((ws) => {
      if (kind === "binary") ws.send(Buffer.from("{}"));
      if (kind === "batch") ws.send("[]");
      if (kind === "malformed") ws.send("{");
      if (kind === "oversized") ws.send("x".repeat(1_048_577));
      if (kind === "rate")
        for (let i = 0; i < 101; i++) ws.send('{"jsonrpc":"2.0","method":"optional"}');
      if (kind === "version") ws.send(initFrame.replace("0.3.0", "0.2.0"));
    });
    try {
      const phases: string[] = [];
      expect(
        await runTunnelConnection(
          { stateDir: saved.stateDir, origin },
          new AbortController().signal,
          { phase: (phase) => phases.push(phase), failed() {} },
          { tcpPort: peer.port, ca: peer.ca, lookup: loopback },
        ),
      ).toEqual({ retry: false, reason: "protocol" });
      expect(phases).not.toContain("ready");
    } finally {
      await peer.close();
      saved.cleanup();
    }
  },
);

test.each(["heartbeat", "expiry", "initialization"])(
  "%s revokes promptly and forces a nonresponsive close within two seconds",
  async (kind) => {
    const saved = await savedTunnelIdentity();
    const prepared = await prepareTunnelRequest({
      stateDir: saved.stateDir,
      requestUrl: `${origin}/api/agent/tunnel`,
    });
    let notify: () => void = () => {};
    const connected = new Promise<void>((resolve) => {
      notify = resolve;
    });
    let remote: import("ws").default | undefined;
    const peer = await tunnelPeer((ws) => {
      remote = ws;
      if (kind !== "initialization") ws.send(initFrame);
    });
    vi.useFakeTimers();
    const failures: TunnelFailure[] = [];
    const abort = new AbortController();
    const run = runTunnelConnection(
      { stateDir: saved.stateDir, origin },
      abort.signal,
      {
        phase(phase) {
          if (phase === (kind === "initialization" ? "initializing" : "ready")) notify();
        },
        failed: (failure) => failures.push(failure),
      },
      {
        tcpPort: peer.port,
        lookup: loopback,
        ca: peer.ca,
        prepare: async () => ({
          ...prepared,
          credentialExpiresAt:
            kind === "expiry" ? Date.now() + 10_000 : prepared.credentialExpiresAt,
        }),
      },
    );
    try {
      await connected;
      // Stop reading: the peer cannot echo a close frame. Control traffic still
      // reaches Host and must not extend its root AHP heartbeat deadline.
      const limit = kind === "heartbeat" ? 30_000 : kind === "expiry" ? 10_000 : 5000;
      await vi.advanceTimersByTimeAsync(limit - 1);
      if (remote) {
        const pong = once(remote, "pong");
        remote.ping();
        await pong;
        remote.pause();
      }
      expect(failures).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      expect(failures).toEqual([
        kind === "heartbeat"
          ? { retry: true, reason: "heartbeat-timeout" }
          : { retry: false, reason: kind === "expiry" ? "credentials" : "protocol" },
      ]);
      await vi.advanceTimersByTimeAsync(2000);
      expect(await run).toEqual(failures[0]);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      abort.abort();
      vi.useRealTimers();
      await peer.close();
      saved.cleanup();
    }
  },
  10_000,
);

test("one total deadline covers a stalled DNS callback and ignores its late answer", async () => {
  const saved = await savedTunnelIdentity();
  const prepared = await prepareTunnelRequest({
    stateDir: saved.stateDir,
    requestUrl: `${origin}/api/agent/tunnel`,
  });
  let answer: () => void = () => {};
  let entered: () => void = () => {};
  const lookupEntered = new Promise<void>((resolve) => {
    entered = resolve;
  });
  vi.useFakeTimers();
  const phases: string[] = [];
  const result = runTunnelConnection(
    { stateDir: saved.stateDir, origin },
    new AbortController().signal,
    { phase: (phase) => phases.push(phase), failed() {} },
    {
      prepare: async () => prepared,
      lookup(_host, options, callback) {
        answer = () => {
          if (options.all) callback(null, [{ address: "127.0.0.1", family: 4 }]);
          else callback(null, "127.0.0.1", 4);
        };
        entered();
      },
    },
  );
  await lookupEntered;
  await vi.advanceTimersByTimeAsync(5000);
  expect(await result).toEqual({ retry: true, reason: "dial-timeout" });
  answer();
  await vi.advanceTimersByTimeAsync(1);
  expect(phases).toEqual([]);
  expect(vi.getTimerCount()).toBe(0);
  saved.cleanup();
});

test("queued output limit rejects a slow consumer before readiness", async () => {
  const saved = await savedTunnelIdentity();
  const peer = await tunnelPeer((ws) => ws.send(initFrame));
  const buffered = vi
    .spyOn(WebSocket.prototype, "bufferedAmount", "get")
    .mockReturnValue(4_194_304);
  try {
    const phases: string[] = [];
    expect(
      await runTunnelConnection(
        { stateDir: saved.stateDir, origin },
        new AbortController().signal,
        { phase: (phase) => phases.push(phase), failed() {} },
        { tcpPort: peer.port, ca: peer.ca, lookup: loopback },
      ),
    ).toEqual({ retry: false, reason: "protocol" });
    expect(phases).not.toContain("ready");
  } finally {
    buffered.mockRestore();
    await peer.close();
    saved.cleanup();
  }
});

test("control pong output obeys the same queue cap", async () => {
  const saved = await savedTunnelIdentity();
  const peer = await tunnelPeer((ws) => ws.ping("control"));
  const buffered = vi
    .spyOn(WebSocket.prototype, "bufferedAmount", "get")
    .mockReturnValue(4_194_304);
  try {
    expect(
      await runTunnelConnection(
        { stateDir: saved.stateDir, origin },
        new AbortController().signal,
        { phase() {}, failed() {} },
        { tcpPort: peer.port, ca: peer.ca, lookup: loopback },
      ),
    ).toEqual({ retry: false, reason: "protocol" });
  } finally {
    buffered.mockRestore();
    await peer.close();
    saved.cleanup();
  }
}, 3000);

test.each(["success", "rejection"])(
  "synchronous preparation %s crossing the deadline rejects late work before timers run",
  async (kind) => {
    const saved = await savedTunnelIdentity();
    const prepared = await prepareTunnelRequest({
      stateDir: saved.stateDir,
      requestUrl: `${origin}/api/agent/tunnel`,
    });
    const peer = await tunnelPeer();
    const clock = vi.spyOn(performance, "now").mockReturnValue(100);
    const lookup = vi.fn(loopback);
    const phases: string[] = [];
    const failures: TunnelFailure[] = [];
    const abort = new AbortController();
    const run = runTunnelConnection(
      { stateDir: saved.stateDir, origin },
      abort.signal,
      { phase: (phase) => phases.push(phase), failed: (failure) => failures.push(failure) },
      {
        tcpPort: peer.port,
        ca: peer.ca,
        lookup,
        prepare: async () => {
          clock.mockReturnValue(5100);
          if (kind === "rejection") throw new Error("Synthetic preparation failure");
          return prepared;
        },
      },
    );
    try {
      await Promise.resolve();
      await Promise.resolve();
      expect(lookup).not.toHaveBeenCalled();
      expect(failures).toEqual([{ retry: true, reason: "dial-timeout" }]);
      expect(await run).toEqual(failures[0]);
      expect(phases).toEqual([]);
    } finally {
      abort.abort();
      await run;
      clock.mockRestore();
      await peer.close();
      saved.cleanup();
    }
  },
);

test("late successful upgrade cannot initialize before the dial timer callback", async () => {
  const saved = await savedTunnelIdentity();
  const clock = vi.spyOn(performance, "now").mockReturnValue(100);
  const peer = await tunnelPeer(() => clock.mockReturnValue(5100));
  const abort = new AbortController();
  const phases: string[] = [];
  try {
    const result = await runTunnelConnection(
      { stateDir: saved.stateDir, origin },
      abort.signal,
      {
        phase(phase) {
          phases.push(phase);
          abort.abort();
        },
        failed() {},
      },
      { tcpPort: peer.port, ca: peer.ca, lookup: loopback },
    );
    expect(result).toEqual({ retry: true, reason: "dial-timeout" });
    expect(phases).toEqual([]);
  } finally {
    abort.abort();
    clock.mockRestore();
    await peer.close();
    saved.cleanup();
  }
});

test.each([-10000, 10000])(
  "on-time upgrade uses monotonic dial time after a wall clock jump of %i",
  async (jump) => {
    const saved = await savedTunnelIdentity();
    const clock = vi.spyOn(performance, "now").mockReturnValue(100);
    const wall = vi.spyOn(Date, "now");
    const peer = await tunnelPeer(() => {
      clock.mockReturnValue(5099);
      wall.mockReturnValue(Date.now() + jump);
    });
    const abort = new AbortController();
    const phases: string[] = [];
    try {
      const result = await runTunnelConnection(
        { stateDir: saved.stateDir, origin },
        abort.signal,
        {
          phase(phase) {
            phases.push(phase);
            abort.abort();
          },
          failed() {},
        },
        { tcpPort: peer.port, ca: peer.ca, lookup: loopback },
      );
      expect(result).toEqual({ retry: true, reason: "network" });
      expect(phases).toEqual(["initializing"]);
    } finally {
      abort.abort();
      wall.mockRestore();
      clock.mockRestore();
      await peer.close();
      saved.cleanup();
    }
  },
);
