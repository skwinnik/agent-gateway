import { test, expect } from "vite-plus/test";
import { openStore } from "../../packages/process-storage/src/index.ts";
import { withAdministration } from "./administrative-scenarios.mjs";
import { transportEnvironment } from "./administrative-jwks.mjs";
import { launch, ready, stop } from "../source-fixture.mjs";
import { nativeSignedRequest, proofNonce } from "./agent-request-clients.mjs";
import {
  agentRequestEdge,
  listenAgentEdge,
  closeAgentEdge,
  edgeRequest,
} from "./agent-request-edge.mjs";
import { nativeKey, tlsMaterial, expiringCredential } from "./tunnel-credentials.ts";
import { NativePeer, object, rootResult, within, until } from "./tunnel-native-peer.ts";
import { holdEvent, releaseEvents, discardDisableResponse } from "./tunnel-http.ts";

const origin = "https://agent.example.test";
const authority = "agent.example.test";
function denial(response) {
  expect(response.status).toBe(403);
  expect(response.upgraded).toBe(false);
  expect(response.body).toBe("");
  expect(response.headers["cache-control"]).toBe("no-store");
  expect(response.headers.location).toBeUndefined();
  expect(response.headers["www-authenticate"]).toBeUndefined();
}
function overload(response) {
  expect(response.status, "Retryable upgrade overload").toBe(503);
  expect(response.upgraded).toBe(false);
  expect(response.body.length <= 1024).toBe(true);
  expect(response.headers["cache-control"]).toBe("no-store");
  expect(response.headers.location).toBeUndefined();
  expect(response.headers.receipt).toBeUndefined();
}
async function scenario(options, run) {
  const material = tlsMaterial();
  const edge = agentRequestEdge(material.key, material.ca);
  const peers = [];
  try {
    const port = await listenAgentEdge(edge);
    const local = { port, ca: material.ca };
    await withAdministration(
      async (gateway) => {
        const headers = [
          ["Host", gateway.config.GATEWAY_ADMIN_HOST],
          ["Cf-Access-Jwt-Assertion", gateway.key.assertion()],
          ["Origin", `https://${gateway.config.GATEWAY_ADMIN_HOST}`],
          ["Content-Type", "application/json"],
        ];
        const send = (request) => edgeRequest({ ...local, ...request });
        const admin = (target, body) =>
          send({ method: "POST", target, headers, body: JSON.stringify(body) });
        const enroll = async () => {
          const key = nativeKey();
          const issued = await admin("/api/admin/registry/links", {});
          expect(issued.status).toBe(200);
          const link = object(JSON.parse(issued.body));
          expect(typeof link.url === "string").toBe(true);
          const response = await send({
            method: "POST",
            target: "/api/agent/register",
            headers: [
              ["Host", authority],
              ["Content-Type", "application/json"],
            ],
            body: JSON.stringify({ token: link.url.split("#")[1], csrPem: key.csrPem }),
          });
          expect(response.status).toBe(201);
          const value = object(JSON.parse(response.body));
          expect(
            typeof value.agentId === "string" && typeof value.certificatePem === "string",
          ).toBe(true);
          return { ...key, agentId: value.agentId, certificatePem: value.certificatePem };
        };
        const proof = (identity, extras = {}) =>
          nativeSignedRequest({ ...identity, kind: "upgrade", ...extras });
        const dial = async (identity, extra = {}) => {
          const request = extra.proof ?? (await proof(identity));
          const peer = new NativePeer({ ...local, headers: request.headers, ...extra });
          peers.push(peer);
          return peer;
        };
        const disable = (identity, disabled = true) =>
          admin("/api/admin/registry/agents/disable", { id: identity.agentId, disabled });
        try {
          await run({ gateway, local, headers, send, admin, enroll, proof, dial, disable, peers });
        } finally {
          const results = await Promise.allSettled(peers.map((peer) => peer.dispose()));
          expect(
            results.every((result) => result.status === "fulfilled"),
            "All native sockets cleaned up",
          ).toBe(true);
          for (const peer of peers) peer.check();
        }
      },
      {
        ...options,
        configured: true,
        configuration: { GATEWAY_AGENT_ORIGIN: origin },
        childLifetime: "tunnelAcceptance",
      },
    );
  } finally {
    await closeAgentEdge(edge);
  }
}

async function withExpiringGateway(gateway, run) {
  gateway.child.child.kill("SIGTERM");
  expect((await within(gateway.child.done, 5000, "Provisioning stop")).code).toBe(0);
  const identity = expiringCredential(gateway.stateDir, 4000);
  const child = launch(
    gateway.child.child.spawnargs[1],
    ["--state-dir", gateway.stateDir],
    { ...gateway.config, ...transportEnvironment(gateway.service) },
    { childLifetime: "tunnelAcceptance" },
  );
  try {
    await ready(child);
    await run(identity);
  } finally {
    child.child.kill("SIGTERM");
    try {
      const result = await within(child.done, 5000, "Expiry gateway shutdown");
      expect(result.code).toBe(0);
      expect(result.stdout.length).toBe(0);
      expect(
        result.stderr.replace(
          /^\(node:\d+\) ExperimentalWarning: SQLite is an experimental feature and might change at any time\n\(Use `node --trace-warnings \.\.\.` to show where the warning was created\)\n/gm,
          "",
        ).length,
      ).toBe(0);
    } finally {
      await stop(child);
    }
  }
}

export function tunnelAcceptance(options = {}) {
  const acceptance = (name, run, timeout = 20000) =>
    test(name, () => scenario(options, run), timeout);

  acceptance(
    "native TLS trust and hostname controls, event and denial controls",
    async ({ gateway, enroll, proof, dial, send }) => {
      const identity = await enroll();
      for (const extra of [{ ca: undefined }, { servername: "wrong.example.test" }]) {
        const peer = await dial(identity, extra);
        expect(await within(peer.opened, 5500, "TLS negative control")).toBe(0);
        expect(peer.messages).toHaveLength(0);
      }
      const event = await proof(identity, { kind: "event", body: Buffer.from([1, 2]) });
      const response = await send(event);
      expect(response.status).toBe(501);
      expect(response.upgraded).toBe(false);
      expect(response.headers.receipt).toBeUndefined();
      expect(response.headers["cache-control"]).toBe("no-store");
      denial(await send(event));
      const invalid = await proof(identity);
      denial(
        await send({
          ...invalid,
          headers: invalid.headers.filter(([name]) => name !== "signature"),
        }),
      );
      const wrongHost = await proof(identity);
      expect([400, 403, 404]).toContain(
        (
          await send({
            ...wrongHost,
            headers: wrongHost.headers.map(([name, value]) => [
              name,
              name === "host" ? "wrong.example.test" : value,
            ]),
          })
        ).status,
      );
      expect(
        (await send({ ...(await proof(identity)), target: "/api/agent/tunnel?extra=1" })).status,
      ).toBe(404);
      await withExpiringGateway(gateway, async (short) => {
        const valid = await send(await proof(short, { kind: "event", body: Buffer.from([1]) }));
        expect(valid.status, "Independent short-lived certificate is accepted").toBe(501);
      });
    },
  );

  acceptance(
    "signed WSS initializes empty and native catalogues and standard AHP ping",
    async ({ enroll, dial }) => {
      const empty = await dial(await enroll());
      const native = await dial(await enroll(), {
        result: rootResult([
          {
            provider: "synthetic",
            displayName: "Native",
            description: "Fixture",
            models: [],
            optionalMetadata: true,
          },
        ]),
      });
      await Promise.all([empty.initialized(), native.initialized()]);
      await until(
        () =>
          [empty, native].every((peer) =>
            peer.messages.some((message) => message.method === "ping"),
          ),
        22000,
        "Standard AHP ping deadline",
      );
      for (const peer of [empty, native]) {
        expect(peer.code).toBeUndefined();
        const ping = peer.messages.find((message) => message.method === "ping");
        expect(ping.id).not.toBe(peer.messages[0].id);
        peer.check();
      }
    },
    30000,
  );

  acceptance(
    "replacement, replay race, fresh reconnect and restart preserve durable admission",
    async ({ gateway, enroll, proof, dial, send }) => {
      const identity = await enroll();
      const first = await dial(identity, { silentInitialize: true });
      const firstInit = await first.initialized();
      const request = await proof(identity);
      const rivals = await Promise.all([
        dial(identity, { proof: request }),
        dial(identity, { proof: request }),
      ]);
      expect((await Promise.all(rivals.map((peer) => peer.opened))).sort((a, b) => a - b)).toEqual([
        101, 403,
      ]);
      const current = rivals.find((peer) => peer.status === 101);
      const currentInit = await current.initialized();
      expect(await within(first.closed, 2500, "Superseded close")).toBe(4001);
      expect(object(firstInit.params).clientId).not.toBe(object(currentInit.params).clientId);
      denial(await send(request));
      current.socket.terminate();
      await current.closed;
      const fresh = await proof(identity);
      expect(proofNonce(fresh.headers.find(([name]) => name === "signature-input")[1])).not.toBe(
        proofNonce(request.headers.find(([name]) => name === "signature-input")[1]),
      );
      const reconnected = await dial(identity, { proof: fresh });
      await reconnected.initialized();
      const shutdown = performance.now();
      gateway.child.child.kill("SIGTERM");
      expect((await within(gateway.child.done, 5000, "Gateway restart stop")).code).toBe(0);
      expect(performance.now() - shutdown < 5000).toBe(true);
      await within(reconnected.closed, 2500, "Restart closes peer");
      const reopened = launch(
        gateway.child.child.spawnargs[1],
        ["--state-dir", gateway.stateDir],
        { ...gateway.config, ...transportEnvironment(gateway.service) },
        { childLifetime: "tunnelAcceptance" },
      );
      try {
        await ready(reopened);
        denial(await send(fresh));
        const afterRestart = await dial(identity);
        await afterRestart.initialized();
        afterRestart.socket.terminate();
        await afterRestart.closed;
        reopened.child.kill("SIGTERM");
        expect((await within(reopened.done, 5000, "Reopened gateway shutdown")).code).toBe(0);
      } finally {
        await stop(reopened);
      }
    },
    30000,
  );

  acceptance(
    "committed disable closes live socket despite discarded response; re-enable requires fresh proof",
    async ({ enroll, proof, dial, disable, send, local, headers }) => {
      const identity = await enroll();
      const request = await proof(identity);
      const peer = await dial(identity, { proof: request });
      await peer.initialized();
      const started = performance.now();
      expect(await discardDisableResponse({ ...local, headers }, identity.agentId)).toBe(200);
      expect(await within(peer.closed, 2500, "Committed disable close")).toBe(4003);
      expect(peer.closeAt - started < 2500).toBe(true);
      denial(await send(await proof(identity)));
      expect((await disable(identity, false)).status).toBe(200);
      denial(await send(request));
      await (await dial(identity)).initialized();
      expect(peer.code).toBe(4003);
    },
  );

  acceptance(
    "disable racing admission cannot leave a live connection",
    async ({ enroll, dial, proof, disable, send }) => {
      const identity = await enroll();
      const existing = await dial(identity);
      await existing.initialized();
      const [racer, committed] = await Promise.all([dial(identity), disable(identity)]);
      expect(committed.status).toBe(200);
      const status = await within(racer.opened, 5500, "Racing upgrade");
      expect([101, 403]).toContain(status);
      if (status === 101)
        expect(await within(racer.closed, 2500, "Racing disable close")).toBe(4003);
      expect([4001, 4003]).toContain(await within(existing.closed, 2500, "Existing revoked"));
      denial(await send(await proof(identity)));
      expect((await disable(identity, false)).status).toBe(200);
      await (await dial(identity)).initialized();
    },
  );

  acceptance(
    "64 occupied verifications yield upgrade 503 without nonce admission and retain event denial",
    async ({ gateway, enroll, proof, dial, send, local }) => {
      const identity = await enroll();
      const request = await proof(identity);
      const event = await proof(identity, { kind: "event", body: Buffer.from([0, 1]) });
      const held = [];
      try {
        const before = gateway.control.counts.incoming;
        for (let i = 0; i < 64; i++) held.push(holdEvent({ ...local, headers: event.headers }));
        await until(
          () => gateway.control.counts.incoming >= before + 64,
          2500,
          "64 requests dispatched",
        );
        overload(await send(request));
        denial(await send(event));
      } finally {
        await releaseEvents(held);
      }
      // Fence cleanup with an event that can only pass after a slot becomes available.
      const acceptedEvent = await send(event);
      expect(acceptedEvent.status).toBe(501);
      expect(acceptedEvent.headers.receipt).toBeUndefined();
      await (await dial(identity, { proof: request })).initialized();
    },
  );

  acceptance(
    "256 tunnels yield retryable capacity 503, allow replacement and recover with fresh proof",
    async ({ enroll, proof, dial, send, disable }) => {
      const identities = [];
      const connections = [];
      // Sequential enrollment avoids turning the capacity test into an enrollment overload test.
      for (let i = 0; i < 256; i++) {
        const identity = await enroll();
        identities.push(identity);
        const peer = await dial(identity);
        await peer.initialized();
        connections.push(peer);
      }
      const overflowIdentity = await enroll();
      const overflow = await proof(overflowIdentity);
      overload(await send(overflow));
      const replacement = await dial(identities[0]);
      await replacement.initialized();
      expect(await within(connections[0].closed, 2500, "Capacity replacement")).toBe(4001);
      expect(connections.slice(1).every((peer) => peer.code === undefined)).toBe(true);
      expect((await disable(identities[1])).status).toBe(200);
      expect(await within(connections[1].closed, 2500, "Capacity slot released")).toBe(4003);
      denial(await send(overflow));
      await (await dial(overflowIdentity)).initialized();
    },
    190000,
  );

  for (const phase of ["initializing", "ready"])
    acceptance(
      `real certificate expiry closes ${phase} peer with 4003`,
      async ({ gateway, dial, send, proof }) => {
        await withExpiringGateway(gateway, async (identity) => {
          const peer = await dial(identity, { silentInitialize: phase === "initializing" });
          await peer.initialized();
          expect(await within(peer.closed, 6500, "Live certificate expiry")).toBe(4003);
          expect(peer.closeAt > peer.started).toBe(true);
          expect(Date.now() >= identity.expiresAt).toBe(true);
          expect(Date.now() - identity.expiresAt < 2500).toBe(true);
          denial(await send(await proof(identity)));
        });
      },
    );

  const invalid = [
    ["missing snapshots", { protocolVersion: "0.3.0", serverSeq: 0 }],
    ["unsupported version", { ...rootResult(), protocolVersion: "9.0.0" }],
    ["negative sequence", { ...rootResult(), serverSeq: -1 }],
    ["unsafe sequence", { ...rootResult(), serverSeq: Number.MAX_SAFE_INTEGER + 1 }],
    [
      "future snapshot",
      {
        ...rootResult(),
        snapshots: [{ resource: "ahp-root://", state: { agents: [] }, fromSeq: 1 }],
      },
    ],
    ["missing descriptor", rootResult([{ provider: "native", displayName: "Native", models: [] }])],
    [
      "wrong descriptor type",
      rootResult([{ provider: 1, displayName: "Native", description: "Fixture", models: [] }]),
    ],
    [
      "wrong models",
      rootResult([
        { provider: "native", displayName: "Native", description: "Fixture", models: {} },
      ]),
    ],
  ];
  for (const [name, result] of invalid) {
    if (typeof name !== "string") throw new Error("Invalid negative case name");
    acceptance(`invalid initialization: ${name}`, async ({ enroll, dial }) => {
      const peer = await dial(await enroll(), { result });
      await peer.initialized();
      await within(peer.closed, 7500, "Invalid initialization closes");
      expect(peer.messages.some((message) => message.method === "ping")).toBe(false);
    });
  }
  for (const kind of ["malformed", "binary", "batch", "oversized", "rate", "wrong-id", "silent"])
    acceptance(`bounded peer failure: ${kind}`, async ({ enroll, dial }) => {
      const pendingInitialization = kind === "wrong-id" || kind === "silent";
      const peer = await dial(await enroll(), { silentInitialize: pendingInitialization });
      const initialize = await peer.initialized();
      if (kind === "malformed") peer.socket.send("{");
      if (kind === "binary") peer.socket.send(Buffer.from("{}"));
      if (kind === "batch") peer.send([]);
      if (kind === "oversized") peer.socket.send("x".repeat(1048577));
      if (kind === "rate")
        for (let i = 0; i < 101; i++) peer.send({ jsonrpc: "2.0", method: "optional-fixture" });
      if (kind === "wrong-id")
        peer.send({ jsonrpc: "2.0", id: `${initialize.id}-wrong`, result: rootResult() });
      const deadline = pendingInitialization ? 7500 : 2500;
      await within(peer.closed, deadline, "Protocol failure closes within its deadline");
      expect(peer.closeAt - peer.initializedAt < deadline).toBe(true);
      expect(peer.messages.some((message) => message.method === "ping")).toBe(false);
    });

  acceptance(
    "control pongs and mismatched or invalid AHP replies cannot satisfy heartbeat",
    async ({ enroll, dial }) => {
      const healthy = await dial(await enroll());
      await healthy.initialized();
      const peers = [];
      for (const pingMode of ["silent", "wrong-id", "wrong-result"]) {
        const peer = await dial(await enroll(), { pingMode });
        await peer.initialized();
        peers.push(peer);
      }
      const controls = setInterval(() => {
        for (const peer of peers) if (peer.socket.readyState === 1) peer.socket.ping();
      }, 500);
      try {
        await Promise.all(
          peers.map((peer) => within(peer.closed, 33000, "AHP heartbeat deadline")),
        );
        for (const peer of peers) {
          expect(peer.messages.some((message) => message.method === "ping")).toBe(true);
          expect(peer.closeAt - peer.initializedAt <= 32500).toBe(true);
        }
        expect(
          healthy.code,
          "Correlated null ping replies keep the peer alive beyond the response deadline",
        ).toBeUndefined();
        healthy.check();
      } finally {
        clearInterval(controls);
      }
    },
    40000,
  );

  for (const signal of ["SIGINT", "SIGTERM"])
    acceptance(
      `${signal} cleans verification, initializing and ready sockets and reopens storage`,
      async ({ gateway, enroll, dial, proof, local }) => {
        const held = [];
        try {
          const identity = await enroll();
          const initializing = await dial(identity, { silentInitialize: true });
          await initializing.initialized();
          const readyPeer = await dial(await enroll());
          await readyPeer.initialized();
          const event = await proof(identity, { kind: "event", body: Buffer.from([0, 1]) });
          const before = gateway.control.counts.incoming;
          held.push(holdEvent({ ...local, headers: event.headers }));
          await until(
            () => gateway.control.counts.incoming > before,
            1000,
            "Pending verification dispatched",
          );
          const started = performance.now();
          gateway.child.child.kill(signal);
          const result = await within(gateway.child.done, 5000, "Gateway signal cleanup");
          expect(result.code).toBe(0);
          expect(performance.now() - started < 5000).toBe(true);
          await Promise.all([
            within(initializing.closed, 2500, "Initializing socket cleanup"),
            within(readyPeer.closed, 2500, "Ready socket cleanup"),
          ]);
          openStore({ role: "gateway", stateDir: gateway.stateDir }).close();
        } finally {
          await releaseEvents(held);
        }
      },
    );
}
