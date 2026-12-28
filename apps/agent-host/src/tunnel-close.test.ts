import { createHash } from "node:crypto";
import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { ClientRequest } from "node:http";
import { createServer } from "node:https";
import { createServer as createTcpServer } from "node:net";
import { Socket } from "node:net";
import type { Duplex } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { Certificate, AttributeTypeAndValue, Extension, GeneralNames, GeneralName } from "pkijs";
import { Integer, Utf8String } from "asn1js";
import { expect, test } from "vite-plus/test";
import { runTunnelConnection } from "./tunnel-connection.ts";
import { createHostLifecycle } from "./tunnel-supervisor.ts";
import { initFrame, loopback } from "./tunnel.test-helper.ts";
import type { PreparedSignedRequest } from "./signed-request.ts";

// All keys/certificates are generated in memory; no state directory is read or written.
async function tlsIdentity(): Promise<{ key: string; cert: string }> {
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ]);
  const cert = new Certificate();
  cert.version = 2;
  cert.serialNumber = new Integer({ value: 1 });
  cert.subject.typesAndValues.push(
    new AttributeTypeAndValue({
      type: "2.5.4.3",
      value: new Utf8String({ value: "enroll.example" }),
    }),
  );
  cert.issuer = cert.subject;
  cert.notBefore.value = new Date(Date.now() - 60000);
  cert.notAfter.value = new Date(Date.now() + 3600000);
  await cert.subjectPublicKeyInfo.importKey(keys.publicKey);
  cert.extensions = [
    new Extension({
      extnID: "2.5.29.17",
      extnValue: new GeneralNames({
        names: [new GeneralName({ type: 2, value: "enroll.example" })],
      })
        .toSchema()
        .toBER(false),
    }),
  ];
  await cert.sign(keys.privateKey, "SHA-256");
  const pem = (name: string, bytes: ArrayBuffer): string =>
    `-----BEGIN ${name}-----\n${Buffer.from(bytes).toString("base64")}\n-----END ${name}-----\n`;
  return {
    key: pem("PRIVATE KEY", await crypto.subtle.exportKey("pkcs8", keys.privateKey)),
    cert: pem("CERTIFICATE", cert.toSchema(true).toBER(false)),
  };
}
function frame(opcode: number, payload: Buffer): Buffer {
  const header = Buffer.alloc(payload.length < 126 ? 2 : 4);
  header[0] = 0x80 | opcode;
  header[1] = payload.length < 126 ? payload.length : 126;
  if (payload.length >= 126) header.writeUInt16BE(payload.length, 2);
  return Buffer.concat([header, payload]);
}
function prepared(): PreparedSignedRequest {
  return {
    kind: "upgrade",
    method: "GET",
    protocol: "https:",
    port: 443,
    followRedirects: false,
    body: undefined,
    hostname: "enroll.example",
    target: "/api/agent/tunnel",
    headers: { Host: "enroll.example" },
    credentialExpiresAt: Date.now() + 3600000,
  };
}
async function waitFor(check: () => boolean, timeout = 4000): Promise<void> {
  const deadline = performance.now() + timeout;
  while (!check()) {
    if (performance.now() >= deadline) throw new Error("Fixture observation deadline");
    await delay(5);
  }
}
// Observe Node's actual client transport, independently of ws events and attempt internals.
function observeTransport(): { order: string[]; sockets: Set<Socket>; dispose(): void } {
  const order: string[] = [];
  const sockets = new Set<Socket>();
  const observe = (socket: Socket): void => {
    if (sockets.has(socket)) return;
    sockets.add(socket);
    socket.once("close", () => order.push("transport-close"));
  };
  const listener = (message: unknown): void => {
    if (
      typeof message !== "object" ||
      message === null ||
      !("request" in message) ||
      !(message.request instanceof ClientRequest)
    )
      return;
    if (message.request.socket) observe(message.request.socket);
    else message.request.once("socket", observe);
  };
  subscribe("http.client.request.start", listener);
  return {
    order,
    sockets,
    dispose() {
      unsubscribe("http.client.request.start", listener);
      for (const socket of sockets) socket.destroy();
    },
  };
}
async function peer(): Promise<{
  port: number;
  ca: string;
  socket(): Duplex;
  close(): Promise<void>;
}> {
  const tls = await tlsIdentity();
  const server = createServer({ ...tls, allowHalfOpen: true });
  const sockets = new Set<Duplex>();
  let upgraded: Duplex | undefined;
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("error", () => {});
  });
  server.on("upgrade", (request, socket) => {
    upgraded = socket;
    // Deliberately keep the writable side open even after the client's FIN.
    if (socket instanceof Socket) socket.allowHalfOpen = true;
    socket.on("error", () => {});
    socket.resume();
    const accept = createHash("sha1")
      .update(`${request.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest("base64");
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    socket.write(frame(1, Buffer.from(initFrame)));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing fixture port");
  return {
    port: address.port,
    ca: tls.cert,
    socket() {
      if (!upgraded) throw new Error("Missing upgraded socket");
      return upgraded;
    },
    async close() {
      upgraded?.destroy();
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

test.each([4001, 4003])(
  "Host peer Close %i without FIN terminates within 2s and stays terminal",
  async (code) => {
    const fixture = await peer();
    const observed = observeTransport();
    const abort = new AbortController();
    const phases: string[] = [];
    const failures: unknown[] = [];
    const run = runTunnelConnection(
      { stateDir: "/unused", origin: "https://enroll.example" },
      abort.signal,
      {
        phase(phase) {
          phases.push(phase);
        },
        failed(failure) {
          failures.push(failure);
        },
      },
      { tcpPort: fixture.port, ca: fixture.ca, lookup: loopback, prepare: async () => prepared() },
    ).then((result) => {
      observed.order.push("attempt-complete");
      return result;
    });
    try {
      await waitFor(() => phases.at(-1) === "ready");
      const payload = Buffer.alloc(2);
      payload.writeUInt16BE(code);
      const started = performance.now();
      fixture.socket().write(frame(8, payload));
      await waitFor(() => phases.at(-1) === "closing", 500);
      expect(failures).toEqual([]);
      await waitFor(() => observed.order.includes("attempt-complete"), 2400);
      expect(performance.now() - started).toBeLessThan(2400);
      expect(await run).toEqual({
        retry: false,
        reason: code === 4001 ? "superseded" : "access-revoked",
      });
      expect(failures).toEqual([await run]);
      expect(observed.order).toEqual(["transport-close", "attempt-complete"]);
    } finally {
      abort.abort();
      await fixture.close();
      await run;
      observed.dispose();
    }
  },
  8000,
);

test("Host peer Close 4001 just before heartbeat expiry preserves terminal classification", async () => {
  const fixture = await peer();
  const abort = new AbortController();
  const phases: string[] = [];
  const failures: unknown[] = [];
  const run = runTunnelConnection(
    { stateDir: "/unused", origin: "https://enroll.example" },
    abort.signal,
    {
      phase(phase) {
        phases.push(phase);
      },
      failed(failure) {
        failures.push(failure);
      },
    },
    { tcpPort: fixture.port, ca: fixture.ca, lookup: loopback, prepare: async () => prepared() },
  );
  try {
    await waitFor(() => phases.at(-1) === "ready");
    await delay(29000);
    const payload = Buffer.alloc(2);
    payload.writeUInt16BE(4001);
    fixture.socket().write(frame(8, payload));
    await delay(1300);
    expect(phases.at(-1)).toBe("closing");
    expect(failures).toEqual([]);
    const result = await run;
    expect(result).toEqual({ retry: false, reason: "superseded" });
    expect(failures).toEqual([result]);
  } finally {
    abort.abort();
    await fixture.close();
    await run;
  }
}, 36000);

test.each(["connecting", "unanswered-close"])(
  "Host %s cancellation observes actual transport close before attempt completion and stopped",
  async (kind) => {
    const fixture = kind === "unanswered-close" ? await peer() : undefined;
    const accepted = new Set<Socket>();
    const tcp = createTcpServer({ allowHalfOpen: true }, (socket) => {
      accepted.add(socket);
      socket.on("error", () => {});
      socket.resume();
    });
    await new Promise<void>((resolve) => tcp.listen(0, "127.0.0.1", resolve));
    const address = tcp.address();
    if (!address || typeof address === "string") throw new Error("Missing fixture port");
    const observed = observeTransport();
    let ready = false;
    const lifecycle = createHostLifecycle({
      report(record) {
        if (record === "tunnel ready") ready = true;
        if (record === "tunnel stopped") observed.order.push("stopped");
      },
      async attempt(signal, events) {
        const result = await runTunnelConnection(
          { stateDir: "/unused", origin: "https://enroll.example" },
          signal,
          events,
          {
            tcpPort: fixture?.port ?? address.port,
            ca: fixture?.ca,
            lookup: loopback,
            prepare: async () => prepared(),
          },
        );
        observed.order.push("attempt-complete");
        return result;
      },
    });
    try {
      await waitFor(() => (fixture ? ready : accepted.size === 1 && observed.sockets.size === 1));
      const started = performance.now();
      await lifecycle.stop();
      expect(performance.now() - started).toBeLessThan(2400);
      expect(observed.order).toEqual(["transport-close", "attempt-complete", "stopped"]);
    } finally {
      await lifecycle.stop();
      observed.dispose();
      await fixture?.close();
      for (const socket of accepted) socket.destroy();
      await new Promise<void>((resolve) => tcp.close(() => resolve()));
    }
  },
  8000,
);
