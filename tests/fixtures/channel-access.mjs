import { test, expect } from "vite-plus/test";
import { request as httpRequest } from "node:http";
import { createConnection } from "node:net";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { withAdministration } from "./administrative-scenarios.mjs";
import { withGateway, settings, startupOutcome } from "./administrative-http.mjs";
import { createHostKeyAndCsr } from "../../apps/agent-host/src/host-identity.ts";
import { nativeSignedRequest } from "./agent-request-clients.mjs";
import { openStore } from "../../packages/process-storage/src/index.ts";

const channelHost = "channel.example.test";
const agentHost = "agent.example.test";
const agentOrigin = `https://${agentHost}`;
const checkTarget = "/api/channel/access/check";
const agentIdPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

function send(method, target, headers = [], body) {
  return new Promise((resolveRequest, rejectRequest) => {
    const request = httpRequest(
      {
        host: "127.0.0.1",
        port: 8080,
        method,
        path: target,
        headers: [
          ...headers,
          ...(body === undefined ||
          headers.some(([name]) => name.toLowerCase() === "content-length")
            ? []
            : [["Content-Length", Buffer.byteLength(body)]]),
        ],
        agent: false,
        timeout: 5000,
      },
      (response) => {
        const chunks = [];
        let size = 0;
        response.on("data", (part) => {
          size += part.length;
          if (size > 150_000) request.destroy(new Error("Local response too large"));
          else chunks.push(part);
        });
        response.once("end", () =>
          resolveRequest({
            status: response.statusCode,
            headers: response.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      },
    );
    request.once("timeout", () => request.destroy(new Error("Local request deadline")));
    request.once("error", () => rejectRequest(new Error("Local HTTP transport failed")));
    request.end(body);
  });
}

function stalledCheck(bearer) {
  return new Promise((resolveSocket, rejectSocket) => {
    const socket = createConnection({ host: "127.0.0.1", port: 8080 });
    const deadline = setTimeout(
      () => socket.destroy(new Error("Local stalled connection deadline")),
      2000,
    );
    socket.once("error", () => {
      clearTimeout(deadline);
      rejectSocket(new Error("Local stalled transport failed"));
    });
    socket.once("close", () => {
      clearTimeout(deadline);
      rejectSocket(new Error("Local stalled transport closed"));
    });
    socket.once("connect", () => {
      socket.write(
        `POST ${checkTarget} HTTP/1.1\r\nHost: ${channelHost}\r\nAuthorization: Bearer ${bearer}\r\nContent-Type: application/json\r\nContent-Length: 2048\r\nConnection: keep-alive\r\n\r\n{`,
        () => {
          clearTimeout(deadline);
          resolveSocket(socket);
        },
      );
    });
  });
}

function value(response, status, expected) {
  expect(response.status).toBe(status);
  expect(response.headers["cache-control"]).toBe("no-store");
  expect(JSON.parse(response.body)).toEqual(expected);
}

function empty(response, status) {
  expect(response.status).toBe(status);
  expect(response.headers["cache-control"]).toBe("no-store");
  expect(response.body).toBe("");
}

export function channelAccessAcceptance(options = {}) {
  test("channel configuration is explicit and preserves public probes", async () => {
    await withGateway(
      settings(),
      async () => {
        const health = await send("GET", "/healthz", [["Host", channelHost]]);
        expect(health.status).toBe(200);
        expect(health.body).toBe("ok");
        const unconfiguredMiss = await send("POST", checkTarget, [["Host", channelHost]]);
        expect(unconfiguredMiss.status).toBe(404);
        expect(unconfiguredMiss.headers["cache-control"]).toBeUndefined();
        expect(
          (await send("GET", "/api/admin/channels", [["Host", settings().GATEWAY_ADMIN_HOST]]))
            .status,
        ).toBe(404);
      },
      { entry: options.entry, revision: options.revision },
    );
  }, 10000);

  test("invalid explicit channel Hosts fail before listening", async () => {
    for (const invalid of [
      "Channel.example.test",
      "channel.example.test:443",
      "console.example.test",
      agentHost,
    ]) {
      await withGateway(
        { ...settings(), GATEWAY_AGENT_ORIGIN: agentOrigin, GATEWAY_CHANNEL_HOST: invalid },
        async ({ done }) => {
          expect(await startupOutcome({ done })).toBe("exited");
          const result = await done;
          expect(result.code).toBe(1);
          expect(result.stdout).toBe("");
          expect(result.stderr).not.toContain(invalid);
        },
        {
          entry: options.entry,
          revision: options.revision,
          startup: false,
          prepare: ({ dir }) =>
            openStore({ role: "gateway", stateDir: join(dir, "state"), create: true }).close(),
          args: ({ dir }) => ["--state-dir", join(dir, "state")],
        },
      );
    }
  }, 30000);

  test("channel Host requires complete administration and writable storage", async () => {
    for (const config of [
      { GATEWAY_CHANNEL_HOST: channelHost },
      { ...settings(), GATEWAY_CHANNEL_HOST: channelHost },
    ]) {
      await withGateway(
        config,
        async ({ done }) => {
          expect(await startupOutcome({ done })).toBe("exited");
          const result = await done;
          expect(result.code).toBe(1);
          expect(result.stdout).toBe("");
        },
        { entry: options.entry, revision: options.revision, startup: false },
      );
    }
  }, 15000);

  test("channel-only setup is protected and never enables agent registration", async () => {
    await withAdministration(
      async (gateway) => {
        const adminHost = gateway.config.GATEWAY_ADMIN_HOST;
        const assertion = gateway.key.assertion();
        const adminHeaders = [
          ["Host", adminHost],
          ["Cf-Access-Jwt-Assertion", assertion],
        ];
        const probe = await send("GET", "/revision", [["Host", channelHost]]);
        expect(probe.status).toBe(200);
        expect(probe.body).toBe(gateway.revision);
        expect((await send("POST", "/api/agent/register", [["Host", agentHost]])).status).toBe(404);
        expect((await send("GET", "/api/admin/status", adminHeaders)).status).toBe(200);
        const page = await send("GET", "/", adminHeaders);
        expect(page.body.includes('data-channels="enabled"')).toBe(true);
        expect(page.body.includes('data-registry="enabled"')).toBe(false);
        value(await send("GET", "/api/admin/channels", adminHeaders), 200, { channels: [] });
        empty(
          await send("GET", "/api/admin/channels", [
            ["Host", channelHost],
            ["Cf-Access-Jwt-Assertion", assertion],
          ]),
          404,
        );
      },
      { ...options, configured: true, configuration: { GATEWAY_CHANNEL_HOST: channelHost } },
    );
  }, 20000);

  test("real enrollment coexists with channel policy, topic binding and restart", async () => {
    await withAdministration(
      async (gateway) => {
        const assertion = gateway.key.assertion();
        const adminHost = gateway.config.GATEWAY_ADMIN_HOST;
        const adminHeaders = [
          ["Host", adminHost],
          ["Cf-Access-Jwt-Assertion", assertion],
        ];
        const mutationHeaders = [
          ...adminHeaders,
          ["Origin", `https://${adminHost}`],
          ["Content-Type", "application/json"],
        ];
        const admin = (target, body) => send("POST", target, mutationHeaders, JSON.stringify(body));
        const adapter = (bearer, body, extraHeaders = []) =>
          send(
            "POST",
            checkTarget,
            [
              ["Host", channelHost],
              ["Authorization", `Bearer ${bearer}`],
              ["Content-Type", "application/json"],
              ...extraHeaders,
            ],
            JSON.stringify(body),
          );

        // Positive controls use the existing enrollment route on the real gateway.
        expect((await send("GET", "/healthz", [["Host", channelHost]])).body).toBe("ok");
        expect((await send("GET", "/revision", [["Host", channelHost]])).body).toBe(
          gateway.revision,
        );
        const link = await admin("/api/admin/registry/links", {});
        expect(link.status).toBe(200);
        const client = await createHostKeyAndCsr();
        const enrollment = await send(
          "POST",
          "/api/agent/register",
          [
            ["Host", agentHost],
            ["Content-Type", "application/json"],
          ],
          JSON.stringify({ token: JSON.parse(link.body).url.split("#")[1], csrPem: client.csrPem }),
        );
        expect(enrollment.status).toBe(201);
        const agentId = JSON.parse(enrollment.body).agentId;
        expect(agentIdPattern.test(agentId)).toBe(true);
        expect((await send("GET", "/api/admin/status", adminHeaders)).status).toBe(200);
        const signed = await nativeSignedRequest({
          certificatePem: JSON.parse(enrollment.body).certificatePem,
          privateKeyPem: client.privateKeyPem,
          kind: "event",
          body: Uint8Array.of(1, 2, 3),
        });
        const signedResult = await send(signed.method, signed.target, signed.headers, signed.body);
        expect(signedResult.status).toBe(501);
        expect(signedResult.headers["cache-control"]).toBe("no-store");

        empty(
          await send(
            "POST",
            "/api/admin/channels/create",
            [...adminHeaders, ["Content-Type", "application/json"]],
            JSON.stringify({ id: "blocked", enabled: true }),
          ),
          403,
        );
        empty(
          await send(
            "POST",
            "/api/admin/channels/create",
            [
              ...mutationHeaders.filter(([name]) => name !== "Origin"),
              ["Origin", `https://${channelHost}`],
            ],
            JSON.stringify({ id: "blocked", enabled: true }),
          ),
          403,
        );
        empty(
          await send("GET", "/api/admin/channels", [
            ["Host", adminHost],
            ["Cf-Access-Jwt-Assertion", "invalid"],
          ]),
          403,
        );
        empty(await send("GET", "/api/admin/channels?x=1", adminHeaders), 404);
        empty(
          await send(
            "POST",
            "/api/admin/channels/create",
            mutationHeaders,
            '{"id":"blocked","id":"blocked","enabled":true}',
          ),
          400,
        );

        value(await send("GET", "/api/admin/channels", adminHeaders), 200, { channels: [] });
        value(await admin("/api/admin/channels/create", { id: "alpha-1", enabled: true }), 200, {
          id: "alpha-1",
          enabled: true,
          hasCredential: false,
        });
        value(await admin("/api/admin/channels/create", { id: "beta-2", enabled: true }), 200, {
          id: "beta-2",
          enabled: true,
          hasCredential: false,
        });
        value(
          await admin("/api/admin/chats/create", { channelId: "alpha-1", chatId: "room" }),
          200,
          { channelId: "alpha-1", chatId: "room", agentIds: [] },
        );
        value(
          await admin("/api/admin/chats/create", { channelId: "alpha-1", chatId: "other" }),
          200,
          { channelId: "alpha-1", chatId: "other", agentIds: [] },
        );
        value(
          await admin("/api/admin/chats/create", { channelId: "beta-2", chatId: "room" }),
          200,
          { channelId: "beta-2", chatId: "room", agentIds: [] },
        );
        const rotation = await admin("/api/admin/channels/credential/rotate", { id: "alpha-1" });
        expect(rotation.status).toBe(200);
        expect(rotation.headers["cache-control"]).toBe("no-store");
        const rotated = JSON.parse(rotation.body);
        expect(Object.keys(rotated).sort()).toEqual(["bearer", "id"]);
        expect(rotated.id).toBe("alpha-1");
        expect(
          typeof rotated.bearer === "string" && /^[A-Za-z0-9_-]{43}$/.test(rotated.bearer),
        ).toBe(true);
        expect(createHash("sha256").update(rotated.bearer, "ascii").digest("hex")).toHaveLength(64);
        const bearer = rotated.bearer;
        const check = { destination: "room", agentId };
        const keyFetches = gateway.service.calls();
        value(await adapter(bearer, check), 200, { allowed: false });
        expect(gateway.service.calls()).toBe(keyFetches);
        value(
          await admin("/api/admin/chats/grants/replace", {
            channelId: "alpha-1",
            chatId: "room",
            agentIds: [agentId],
          }),
          200,
          { channelId: "alpha-1", chatId: "room", agentIds: [agentId] },
        );
        value(await adapter(bearer, check), 200, { allowed: true });
        const betaRotation = await admin("/api/admin/channels/credential/rotate", { id: "beta-2" });
        expect(betaRotation.status).toBe(200);
        const betaBearer = JSON.parse(betaRotation.body).bearer;
        value(await adapter(betaBearer, check), 200, { allowed: false });
        value(
          await admin("/api/admin/chats/grants/replace", {
            channelId: "beta-2",
            chatId: "room",
            agentIds: [agentId],
          }),
          200,
          { channelId: "beta-2", chatId: "room", agentIds: [agentId] },
        );
        value(await adapter(betaBearer, check), 200, { allowed: true });
        value(
          await adapter(bearer, { ...check, topic: { id: "topic", parentChatId: "room" } }),
          200,
          { allowed: true },
        );
        value(await adapter(bearer, { destination: "other", agentId }), 200, { allowed: false });
        value(
          await admin("/api/admin/chats/grants/replace", {
            channelId: "alpha-1",
            chatId: "other",
            agentIds: [agentId],
          }),
          200,
          { channelId: "alpha-1", chatId: "other", agentIds: [agentId] },
        );
        value(await adapter(bearer, { destination: "other", agentId }), 200, { allowed: true });
        empty(
          await adapter(bearer, {
            destination: "other",
            agentId,
            topic: { id: "topic", parentChatId: "other" },
          }),
          409,
        );
        const disable = await admin("/api/admin/registry/agents/disable", {
          id: agentId,
          disabled: true,
        });
        expect(disable.status).toBe(200);
        value(await adapter(bearer, check), 200, { allowed: false });
        value(await adapter(betaBearer, check), 200, { allowed: false });
        const enable = await admin("/api/admin/registry/agents/disable", {
          id: agentId,
          disabled: false,
        });
        expect(enable.status).toBe(200);
        value(await adapter(bearer, check), 200, { allowed: true });
        value(await adapter(betaBearer, check), 200, { allowed: true });
        value(
          await admin("/api/admin/chats/grants/replace", {
            channelId: "alpha-1",
            chatId: "room",
            agentIds: [],
          }),
          200,
          { channelId: "alpha-1", chatId: "room", agentIds: [] },
        );
        value(
          await adapter(bearer, { ...check, topic: { id: "topic", parentChatId: "room" } }),
          200,
          { allowed: false },
        );
        value(
          await admin("/api/admin/chats/grants/replace", {
            channelId: "alpha-1",
            chatId: "room",
            agentIds: [agentId],
          }),
          200,
          { channelId: "alpha-1", chatId: "room", agentIds: [agentId] },
        );
        value(await adapter(bearer, check), 200, { allowed: true });
        value(await admin("/api/admin/channels/state", { id: "alpha-1", enabled: false }), 200, {
          id: "alpha-1",
          enabled: false,
          hasCredential: true,
        });
        empty(await adapter(bearer, check), 401);
        value(await admin("/api/admin/channels/state", { id: "alpha-1", enabled: true }), 200, {
          id: "alpha-1",
          enabled: true,
          hasCredential: true,
        });
        const next = await admin("/api/admin/channels/credential/rotate", { id: "alpha-1" });
        expect(next.status).toBe(200);
        const nextBearer = JSON.parse(next.body).bearer;
        empty(await adapter(bearer, check), 401);
        value(await adapter(nextBearer, check), 200, { allowed: true });
        expect(
          (await send("GET", "/api/admin/channels", adminHeaders)).body.includes(nextBearer),
        ).toBe(false);
        expect((await send("GET", "/api/admin/channels", adminHeaders)).body.includes(bearer)).toBe(
          false,
        );

        gateway.child.child.kill("SIGTERM");
        await gateway.child.done;
        const { launch, ready, stop } = await import("../source-fixture.mjs");
        const help = launch(gateway.child.child.spawnargs[1], ["--help"]);
        expect(await help.done).toMatchObject({ code: 0, signal: null });
        const status = launch(gateway.child.child.spawnargs[1], [
          "storage",
          "status",
          "--state-dir",
          gateway.stateDir,
        ]);
        const offline = await status.done;
        expect(offline.code).toBe(0);
        expect(offline.stderr).toBe("");
        expect(JSON.parse(offline.stdout).role).toBe("gateway");
        const restarted = launch(
          gateway.child.child.spawnargs[1],
          ["--state-dir", gateway.stateDir],
          {
            ...gateway.config,
            GATEWAY_AGENT_ORIGIN: agentOrigin,
            ...(await import("./administrative-jwks.mjs")).transportEnvironment(gateway.service),
          },
        );
        try {
          await ready(restarted);
          value(await adapter(nextBearer, check), 200, { allowed: true });
          empty(await adapter(bearer, check), 401);
        } finally {
          restarted.child.kill("SIGTERM");
          await stop(restarted);
        }
      },
      {
        ...options,
        configured: true,
        configuration: { GATEWAY_CHANNEL_HOST: channelHost, GATEWAY_AGENT_ORIGIN: agentOrigin },
      },
    );
  }, 30000);

  test("100 maximum-length chat pages preserve all 64 grants and advance cursors", async () => {
    const clients = await Promise.all(Array.from({ length: 64 }, () => createHostKeyAndCsr()));
    await withAdministration(
      async (gateway) => {
        const assertion = gateway.key.assertion();
        const adminHost = gateway.config.GATEWAY_ADMIN_HOST;
        const mutation = [
          ["Host", adminHost],
          ["Cf-Access-Jwt-Assertion", assertion],
          ["Origin", `https://${adminHost}`],
          ["Content-Type", "application/json"],
        ];
        const admin = (target, body) => send("POST", target, mutation, JSON.stringify(body));
        const agentIds = [];
        for (let index = 0; index < 64; index++) {
          const link = await admin("/api/admin/registry/links", {});
          expect(link.status).toBe(200);
          const enrollment = await send(
            "POST",
            "/api/agent/register",
            [
              ["Host", agentHost],
              ["Content-Type", "application/json"],
            ],
            JSON.stringify({
              token: JSON.parse(link.body).url.split("#")[1],
              csrPem: clients[index].csrPem,
            }),
          );
          expect(enrollment.status).toBe(201);
          agentIds.push(JSON.parse(enrollment.body).agentId);
        }
        agentIds.sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
        value(await admin("/api/admin/channels/create", { id: "paging", enabled: true }), 200, {
          id: "paging",
          enabled: true,
          hasCredential: false,
        });
        const chatIds = Array.from(
          { length: 100 },
          (_, index) => String(index).padStart(3, "0") + "a".repeat(125),
        );
        for (let start = 0; start < chatIds.length; start += 8)
          await Promise.all(
            chatIds.slice(start, start + 8).map(async (chatId) => {
              expect(
                (await admin("/api/admin/chats/create", { channelId: "paging", chatId })).status,
              ).toBe(200);
              value(
                await admin("/api/admin/chats/grants/replace", {
                  channelId: "paging",
                  chatId,
                  agentIds,
                }),
                200,
                { channelId: "paging", chatId, agentIds },
              );
            }),
          );
        const seen = [];
        let after = null;
        const pages = [];
        do {
          const response = await admin("/api/admin/chats/page", {
            channelId: "paging",
            after,
            limit: 100,
          });
          expect(response.status).toBe(200);
          expect(response.headers["cache-control"]).toBe("no-store");
          expect(Buffer.byteLength(response.body)).toBeLessThanOrEqual(128 * 1024);
          const page = JSON.parse(response.body);
          expect(Object.keys(page).sort()).toEqual(["items", "nextAfter"]);
          expect(page.items.length).toBeGreaterThan(0);
          for (const item of page.items) {
            expect(Object.keys(item).sort()).toEqual(["agentIds", "id"]);
            expect(item.agentIds).toEqual(agentIds);
            seen.push(item.id);
          }
          after = page.nextAfter;
          if (after !== null) expect(after).toBe(seen.at(-1));
          pages.push({ length: page.items.length, nextAfter: after });
        } while (after !== null && pages.length <= 3);
        expect(pages).toEqual([
          { length: 49, nextAfter: chatIds[48] },
          { length: 49, nextAfter: chatIds[97] },
          { length: 2, nextAfter: null },
        ]);
        expect(after).toBeNull();
        expect(seen).toEqual(chatIds);
      },
      {
        ...options,
        configured: true,
        childLifetime: "bulkEnrollmentAndPagination",
        configuration: { GATEWAY_CHANNEL_HOST: channelHost, GATEWAY_AGENT_ORIGIN: agentOrigin },
      },
    );
  }, 120000);

  test("adapter enforces exact Host, bearer, body and overload boundaries", async () => {
    await withAdministration(
      async (gateway) => {
        const adminHost = gateway.config.GATEWAY_ADMIN_HOST;
        const assertion = gateway.key.assertion();
        const adminHeaders = [
          ["Host", adminHost],
          ["Cf-Access-Jwt-Assertion", assertion],
        ];
        const mutation = [
          ...adminHeaders,
          ["Origin", `https://${adminHost}`],
          ["Content-Type", "application/json"],
        ];
        expect((await send("GET", "/api/admin/status", adminHeaders)).status).toBe(200);
        value(
          await send(
            "POST",
            "/api/admin/channels/create",
            mutation,
            JSON.stringify({ id: "alpha", enabled: true }),
          ),
          200,
          { id: "alpha", enabled: true, hasCredential: false },
        );
        const rotation = await send(
          "POST",
          "/api/admin/channels/credential/rotate",
          mutation,
          JSON.stringify({ id: "alpha" }),
        );
        expect(rotation.status).toBe(200);
        const bearer = JSON.parse(rotation.body).bearer;
        const headers = [
          ["Host", channelHost],
          ["Authorization", `Bearer ${bearer}`],
          ["Content-Type", "application/json"],
        ];
        const body = JSON.stringify({
          destination: "room",
          agentId: "00000000-0000-4000-8000-000000000001",
        });
        for (const target of [
          checkTarget + "/",
          checkTarget + "?x=1",
          "/api/channel/access/%63heck",
          "/api/admin/channels",
          "/api/agent/register",
        ])
          empty(await send("POST", target, headers, body), 404);
        for (const wrong of [adminHost, agentHost, "wrong.example.test"])
          empty(await send("POST", checkTarget, [["Host", wrong], ...headers.slice(1)], body), 404);
        empty(
          await send(
            "POST",
            checkTarget,
            [["Host", channelHost], ["Host", channelHost], ...headers.slice(1)],
            body,
          ),
          404,
        );
        value(
          await send(
            "POST",
            checkTarget,
            [["Host", channelHost], ["X-Forwarded-Host", adminHost], ...headers.slice(1)],
            body,
          ),
          200,
          { allowed: false },
        );
        empty(await send("GET", checkTarget, headers), 404);
        empty(
          await send(
            "POST",
            checkTarget,
            [
              ["Host", channelHost],
              ["Content-Type", "application/json"],
            ],
            body,
          ),
          401,
        );
        empty(
          await send(
            "POST",
            checkTarget,
            [...headers, ["Authorization", `Bearer ${bearer}`]],
            body,
          ),
          401,
        );
        empty(
          await send(
            "POST",
            checkTarget,
            [
              ["Host", channelHost],
              ["Authorization", "Bearer invalid"],
              ["Content-Type", "application/json"],
            ],
            body,
          ),
          401,
        );
        for (const bad of [
          "{}",
          '{"destination":"room","destination":"room","agentId":"00000000-0000-4000-8000-000000000001"}',
          "x".repeat(2049),
        ])
          empty(await send("POST", checkTarget, headers, bad), 400);
        const beforeAdapter = gateway.service.calls();
        const stalled = [];
        const hardStop = setTimeout(() => {
          for (const socket of stalled) socket.destroy();
          gateway.child.child.kill("SIGKILL");
        }, 6500);
        try {
          for (let index = 0; index < 64; index++) stalled.push(await stalledCheck(bearer));
          empty(await send("POST", checkTarget, headers, body), 503);
          const released = Promise.all(
            stalled.map((socket) =>
              socket.destroyed
                ? Promise.resolve()
                : new Promise((resolveClose) => socket.once("close", resolveClose)),
            ),
          );
          for (const socket of stalled) socket.destroy();
          await released;
          value(await send("POST", checkTarget, headers, body), 200, { allowed: false });
        } finally {
          clearTimeout(hardStop);
          for (const socket of stalled) socket.destroy();
        }
        expect(gateway.service.calls()).toBe(beforeAdapter);
      },
      { ...options, configured: true, configuration: { GATEWAY_CHANNEL_HOST: channelHost } },
    );
  }, 30000);
}
