import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebSocket } from "ws";
import { openStore } from "@agent-gateway/process-storage";
import { expect, test } from "vite-plus/test";

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function headers(value: unknown): value is Record<string, string> {
  return object(value) && Object.values(value).every((item) => typeof item === "string");
}

test.each(["SIGINT", "SIGTERM"] as const)(
  "native serving lifecycle settles all tunnel phases on %s using ephemeral ports",
  async (signal) => {
    for (const phase of [
      "verification",
      "late-verification",
      "initialization",
      "heartbeat",
      "closing",
    ]) {
      const directory = mkdtempSync(
        join(process.env.GATEWAY_TEST_EVIDENCE_ROOT ?? tmpdir(), "tunnel-process-"),
      );
      const stateDir = join(directory, "state");
      const child = spawn(
        process.execPath,
        ["apps/gateway/src/tunnel-process-fixture.ts", stateDir, phase],
        { stdio: ["ignore", "ignore", "pipe", "ipc"] },
      );
      let stderr = "";
      if (!child.stderr) throw new Error("Missing stderr pipe");
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (part: string) => {
        stderr = (stderr + part).slice(-4096);
      });
      const closed = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
        (resolve) =>
          child.once("close", (code, exitSignal) => resolve({ code, signal: exitSignal })),
      );
      const watchdog = setTimeout(() => child.kill("SIGKILL"), 33000);
      let peer: WebSocket | undefined;
      let readyTimer: ReturnType<typeof setTimeout> | undefined;
      let phaseTimer: ReturnType<typeof setTimeout> | undefined;
      try {
        const ready = await new Promise<{ port: number; headers: Record<string, string> }>(
          (resolve, reject) => {
            readyTimer = setTimeout(() => reject(new Error("Native startup deadline")), 5000);
            child.once("error", reject);
            child.on("message", (value: unknown) => {
              if (
                object(value) &&
                value.type === "ready" &&
                typeof value.port === "number" &&
                headers(value.headers)
              ) {
                clearTimeout(readyTimer);
                resolve({ port: value.port, headers: value.headers });
              }
            });
            child.once("exit", () => reject(new Error(`Native startup exited: ${stderr}`)));
          },
        );
        for (const key of ["Connection", "Upgrade", "Sec-WebSocket-Key", "Sec-WebSocket-Version"])
          delete ready.headers[key];
        const reached = new Promise<void>((resolve, reject) => {
          phaseTimer = setTimeout(() => reject(new Error("Native phase deadline")), 26000);
          if (phase === "verification" || phase === "late-verification")
            child.on("message", (value: unknown) => {
              if (object(value) && value.type === "verifying") {
                clearTimeout(phaseTimer);
                resolve();
              }
            });
          const socket = new WebSocket(`ws://127.0.0.1:${ready.port}/api/agent/tunnel`, {
            headers: ready.headers,
            perMessageDeflate: false,
            handshakeTimeout: 5000,
          });
          peer = socket;
          socket.on("error", () => {});
          socket.on("message", (bytes) => {
            try {
              const request: unknown = JSON.parse(
                (Array.isArray(bytes)
                  ? Buffer.concat(bytes)
                  : Buffer.isBuffer(bytes)
                    ? bytes
                    : Buffer.from(bytes)
                ).toString(),
              );
              if (!object(request) || typeof request.id !== "number")
                throw new Error("Invalid request");
              if (request.method === "initialize") {
                if (phase === "initialization") {
                  clearTimeout(phaseTimer);
                  resolve();
                  return;
                }
                if (phase === "closing") {
                  socket.pause();
                  socket.send("{");
                  setTimeout(() => {
                    clearTimeout(phaseTimer);
                    resolve();
                  }, 50);
                  return;
                }
                socket.send(
                  JSON.stringify({
                    jsonrpc: "2.0",
                    id: request.id,
                    result: {
                      protocolVersion: "0.3.0",
                      serverSeq: 0,
                      snapshots: [{ resource: "ahp-root://", fromSeq: 0, state: { agents: [] } }],
                    },
                  }),
                );
              } else if (request.method === "listSessions") {
                socket.send(
                  JSON.stringify({ jsonrpc: "2.0", id: request.id, result: { items: [] } }),
                );
              } else if (request.method === "ping" && phase === "heartbeat") {
                clearTimeout(phaseTimer);
                resolve();
              } else reject(new Error("Unexpected command"));
            } catch (error) {
              reject(error);
            }
          });
        });
        await reached;
        const start = Date.now();
        child.kill(signal);
        const exited = await closed;
        expect(exited, `${phase}: ${stderr}`).toEqual({ code: 0, signal: null });
        expect(Date.now() - start).toBeLessThan(5000);
        expect(stderr).not.toMatch(/unhandled|cleanup failed|startup failed/i);
        const reopened = openStore({ role: "gateway", stateDir });
        try {
          expect(reopened.transaction((tx) => tx.registrySnapshot(Date.now()).agents)).toHaveLength(
            1,
          );
        } finally {
          reopened.close();
        }
      } finally {
        clearTimeout(watchdog);
        clearTimeout(readyTimer);
        clearTimeout(phaseTimer);
        peer?.terminate();
        child.kill("SIGKILL");
        await closed;
        rmSync(directory, { recursive: true, force: true });
      }
    }
  },
  65000,
);
