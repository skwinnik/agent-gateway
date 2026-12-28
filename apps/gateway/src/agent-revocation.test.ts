import { createServer, request as httpRequest } from "node:http";
import { performance } from "node:perf_hooks";
import { expect, test } from "vite-plus/test";
import { handleRegistryAdmin } from "./registry-http.ts";
import { tunnelIdentity, tunnelStore } from "./tunnel-test-fixture.ts";

test.each(["lost-response", "authorization-expired", "failed-commit", "enabled"])(
  "disable notifies synchronously after commit: %s",
  async (scenario) => {
    const identity = await tunnelIdentity();
    const { store, state } = tunnelStore(identity);
    const notified: string[] = [];
    let current = true;
    let inTransaction = false;
    const server = createServer((request, response) => {
      state.afterCommit = () => {
        inTransaction = false;
        if (scenario === "lost-response") response.destroy();
        if (scenario === "authorization-expired") current = false;
      };
      state.failCommit = scenario === "failed-commit";
      void handleRegistryAdmin({
        request,
        response,
        signal: new AbortController().signal,
        current: { isCurrent: () => current },
        adminHost: "admin.example.test",
        agentOrigin: "https://agent.example.test",
        store: {
          transaction<T>(
            callback: (tx: import("./registry-store.ts").RegistryTransaction) => T,
            ...sync: T extends PromiseLike<unknown> ? [never] : []
          ): T {
            inTransaction = true;
            return store.transaction(callback, ...sync);
          },
          close: () => {},
        },
        deadline: performance.now() + 5000,
        stopping: () => false,
        onAgentDisabled: (id) => {
          expect(inTransaction).toBe(false);
          notified.push(id);
        },
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing port");
    try {
      const status = await new Promise<number>((resolve) => {
        const body = JSON.stringify({
          id: identity.credential.agentId,
          disabled: scenario !== "enabled",
        });
        const request = httpRequest(
          {
            hostname: "127.0.0.1",
            port: address.port,
            method: "POST",
            path: "/api/admin/registry/agents/disable",
            headers: {
              Host: "admin.example.test",
              Origin: "https://admin.example.test",
              "Content-Type": "application/json",
              "Content-Length": Buffer.byteLength(body),
            },
          },
          (response) => {
            response.resume();
            response.once("end", () => resolve(response.statusCode ?? 0));
          },
        );
        request.setTimeout(5000, () => request.destroy());
        request.once("error", () => resolve(0));
        request.end(body);
      });
      expect(notified).toEqual(
        scenario === "failed-commit" || scenario === "enabled" ? [] : [identity.credential.agentId],
      );
      expect(status).toBe(
        scenario === "lost-response"
          ? 0
          : scenario === "authorization-expired"
            ? 403
            : scenario === "failed-commit"
              ? 503
              : 200,
      );
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  },
);
