import { spawn, spawnSync } from "node:child_process";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vite-plus/test";
import { initFrame, savedTunnelIdentity, tunnelPeer } from "./tunnel.test-helper.ts";

const entry = fileURLToPath(new URL("./index.ts", import.meta.url));
const preload = fileURLToPath(new URL("./tunnel-preload.test-entry.ts", import.meta.url));
function launch(
  stateDir: string,
  port: number,
  caFile: string,
  stage: string,
): {
  child: ChildProcessWithoutNullStreams;
  output(): string;
  waitFor(text: string): Promise<void>;
  close(signal: NodeJS.Signals): Promise<void>;
  cleanup(): Promise<void>;
} {
  const child = spawn(
    process.execPath,
    ["--import", preload, entry, "tunnel", "--state-dir", stateDir],
    {
      env: {
        PATH: process.env.PATH,
        NODE_EXTRA_CA_CERTS: caFile,
        HOST_TEST_PORT: String(port),
        HOST_TEST_STAGE: stage,
      },
      stdio: "pipe",
    },
  );
  let output = "";
  const deadline = setTimeout(() => child.kill("SIGKILL"), 12_000);
  const completed = once(child, "close");
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding("utf8");
    stream.on("data", (part: string) => {
      output += part;
      if (output.length > 16_384) child.kill("SIGKILL");
    });
  }
  child.once("close", () => clearTimeout(deadline));
  return {
    child,
    output: () => output,
    async waitFor(text) {
      if (output.includes(text)) return;
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () => done(new Error(`Missing fixture phase ${text}: ${output}`)),
          8000,
        );
        const inspect = (): void => {
          if (output.includes(text)) done();
        };
        const closed = (): void => done(new Error("Early fixture exit"));
        function done(error?: Error): void {
          clearTimeout(timer);
          child.stderr.removeListener("data", inspect);
          child.removeListener("close", closed);
          if (error) reject(error);
          else resolve();
        }
        child.stderr.on("data", inspect);
        child.once("close", closed);
      });
    },
    async cleanup() {
      child.kill("SIGKILL");
      await completed;
    },
    async close(signal) {
      const started = Date.now();
      child.kill(signal);
      const [code, exitSignal] = await completed;
      expect(exitSignal).toBeNull();
      expect(code).toBe(0);
      expect(Date.now() - started).toBeLessThan(5000);
      expect(output).toContain("tunnel stopping");
      expect(output).toContain("tunnel stopped");
      expect(output.indexOf("tunnel stopping")).toBeLessThan(output.indexOf("tunnel stopped"));
      expect(output).not.toMatch(
        /PRIVATE KEY|CERTIFICATE|signature-input|synthetic-secret|init-fixture/,
      );
    },
  };
}

test("CLI help and malformed tunnel invocations remain one-shot", () => {
  const help = spawnSync(process.execPath, [entry, "--help"], { encoding: "utf8", timeout: 5000 });
  expect(help.status).toBe(0);
  expect(help.stdout).toContain("tunnel --state-dir <absolute-directory>");
  for (const args of [
    ["tunnel"],
    ["tunnel", "--state-dir", "relative"],
    ["tunnel", "--state-dir", "/tmp", "extra"],
  ]) {
    const child = spawnSync(process.execPath, [entry, ...args], {
      encoding: "utf8",
      timeout: 5000,
    });
    expect(child.status).toBe(1);
    expect(child.stderr).not.toContain("connecting");
  }
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  test.each([
    "dns",
    "tcp",
    "tls",
    "upgrade",
    "initializing",
    "ready",
    "retrying",
    "closing",
    "paused",
  ])(
    `actual CLI ${signal} during %s drains within five seconds`,
    async (stage) => {
      const saved = await savedTunnelIdentity();
      const peer = await tunnelPeer(
        ["initializing", "ready", "closing", "paused"].includes(stage)
          ? (ws) => {
              if (stage === "ready") ws.send(initFrame);
              if (stage === "paused") ws.close(4003, "synthetic-secret");
              if (stage === "closing") {
                ws.send("[]");
                ws.pause();
              }
            }
          : undefined,
      );
      if (stage === "retrying")
        peer.server.on("upgrade", (_req, socket) =>
          socket.end("HTTP/1.1 503 Busy\r\nContent-Length: 0\r\n\r\n"),
        );
      if (stage === "upgrade") peer.server.on("upgrade", () => {});
      const raw = createServer((socket) => {
        socket.on("error", () => {});
      });
      const rawSockets = new Set<import("node:net").Socket>();
      raw.on("connection", (socket) => {
        rawSockets.add(socket);
        socket.on("close", () => rawSockets.delete(socket));
      });
      raw.listen(0, "127.0.0.1");
      await once(raw, "listening");
      const address = raw.address();
      if (!address || typeof address === "string") throw new Error("Fixture address");
      const run = launch(
        saved.stateDir,
        stage === "tls" ? address.port : peer.port,
        peer.caFile,
        stage,
      );
      try {
        await run.waitFor(
          stage === "dns"
            ? "fixture dns pending"
            : stage === "tcp"
              ? "fixture tcp pending"
              : stage === "tls" || stage === "upgrade"
                ? "fixture dial entered"
                : stage === "closing"
                  ? "reason=protocol"
                  : `tunnel ${stage}`,
        );
        await run.close(signal);
      } finally {
        await run.cleanup();
        for (const socket of rawSockets) socket.destroy();
        await new Promise<void>((resolve) => raw.close(() => resolve()));
        await peer.close();
        saved.cleanup();
      }
    },
    15_000,
  );
}

test("invalid proxy config pauses locally with redacted restart guidance", async () => {
  const saved = await savedTunnelIdentity();
  const config = join(saved.stateDir, "proxy.json");
  writeFileSync(
    config,
    '{"gateway":{"origin":"https://wrong.example","httpHeaders":{"host":"${SECRET}"}}}',
  );
  const child = spawn(process.execPath, [entry, "tunnel", "--state-dir", saved.stateDir], {
    env: { AGENT_HOST_CONFIG_FILE: config, SECRET: "synthetic-secret" },
    stdio: "pipe",
  });
  let output = "";
  let signalled = false;
  const deadline = setTimeout(() => child.kill("SIGKILL"), 5000);
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (part: string) => {
    output += part;
    if (!signalled && output.includes("explicit restart")) {
      signalled = true;
      child.kill("SIGTERM");
    }
  });
  try {
    const [code] = await once(child, "close");
    expect(code).toBe(0);
    expect(output).toContain("reason=configuration");
    expect(output).not.toContain("synthetic-secret");
  } finally {
    clearTimeout(deadline);
    child.kill("SIGKILL");
    saved.cleanup();
  }
});

test.each(["dns", "tcp", "tls", "upgrade", "storage"])(
  "actual CLI %s has one five-second total dial deadline",
  async (stage) => {
    const saved = await savedTunnelIdentity();
    const peer = await tunnelPeer();
    peer.server.on("upgrade", () => {});
    const sockets = new Set<import("node:net").Socket>();
    const raw = createServer((socket) => {
      sockets.add(socket);
      socket.on("close", () => sockets.delete(socket));
      socket.on("error", () => {});
    });
    raw.listen(0, "127.0.0.1");
    await once(raw, "listening");
    const address = raw.address();
    if (!address || typeof address === "string") throw new Error("Fixture address");
    const run = launch(
      saved.stateDir,
      stage === "tls" ? address.port : peer.port,
      peer.caFile,
      stage,
    );
    try {
      await run.waitFor("tunnel connecting");
      const started = Date.now();
      await run.waitFor("reason=dial-timeout");
      const elapsed = Date.now() - started;
      expect(elapsed).toBeGreaterThan(4500);
      expect(elapsed).toBeLessThan(6000);
      expect(run.output().match(/tunnel connecting/g)).toHaveLength(1);
      await run.close("SIGTERM");
      if (stage === "dns") expect(run.output()).toContain("fixture dns drained");
      if (stage === "storage") {
        expect(run.output()).toContain("fixture storage pending");
        expect(run.output()).toContain("fixture storage timed out and drained");
        expect(run.output()).not.toContain("fixture dial entered");
        expect(run.output()).not.toContain("reason=credentials");
      }
    } finally {
      await run.cleanup();
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => raw.close(() => resolve()));
      await peer.close();
      saved.cleanup();
    }
  },
  15_000,
);

test("actual CLI prompt saved-state preparation failure remains credentials", async () => {
  const saved = await savedTunnelIdentity();
  const peer = await tunnelPeer();
  const run = launch(saved.stateDir, peer.port, peer.caFile, "storage-reject");
  try {
    await run.waitFor("tunnel connecting");
    const started = performance.now();
    await run.waitFor("reason=credentials");
    expect(performance.now() - started).toBeLessThan(5000);
    expect(run.output()).toContain("fixture storage rejected");
    expect(run.output()).not.toContain("fixture dial entered");
    expect(run.output()).not.toContain("reason=dial-timeout");
    expect(run.output().match(/tunnel connecting/g)).toHaveLength(1);
    await run.close("SIGTERM");
  } finally {
    await run.cleanup();
    await peer.close();
    saved.cleanup();
  }
});
