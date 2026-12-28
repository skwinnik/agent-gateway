import { expect, test } from "vite-plus/test";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer } from "node:https";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { once } from "node:events";
import {
  root,
  sourceEntry,
  syntheticTlsFiles,
  ptyConnect,
  runDurableCase,
} from "./enrollment-command.test-helper.ts";

const preload = join(root, "apps/agent-host/src/tcp-fixture.test-entry.ts");
const transportProbe = join(root, "apps/agent-host/src/tcp-client.test-entry.ts");

test(
  "connect hides terminal input and keeps the link out of process arguments",
  { timeout: 15_000 },
  async () => {
    const tlsFiles = syntheticTlsFiles();
    const stateDir = mkdtempSync(join(tmpdir(), "host-tty-"));
    try {
      const token = randomBytes(32).toString("base64url");
      const link = `https://enroll.example/connect#${token}#extra`;
      const result = await ptyConnect(sourceEntry, stateDir, link, 1, tlsFiles.cert);
      expect(result.code).toBe(1);
      expect(result.output.includes("Enrollment link: ")).toBe(true);
      expect(result.argv.join(" ").includes(token)).toBe(false);
      expect(result.output.includes(token)).toBe(false);
      expect(result.output.includes(link)).toBe(false);
      expect(readdirSync(stateDir)).toEqual([]);
    } finally {
      rmSync(tlsFiles.dir, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    }
  },
);

test(
  "connect requires an initialized store and does not create one",
  { timeout: 15_000 },
  async () => {
    const tlsFiles = syntheticTlsFiles();
    const stateDir = mkdtempSync(join(tmpdir(), "host-missing-"));
    try {
      const link = `https://enroll.example/connect#${randomBytes(32).toString("base64url")}`;
      const result = await ptyConnect(sourceEntry, stateDir, link, 1, tlsFiles.cert);
      expect(result.code).toBe(1);
      expect(result.output.includes("Enrollment link: ")).toBe(true);
      expect(result.output.includes(link)).toBe(false);
      expect(readdirSync(stateDir)).toEqual([]);
    } finally {
      rmSync(tlsFiles.dir, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    }
  },
);

test(
  "fixed client transport verifies TLS through a loopback TCP fixture",
  { timeout: 10_000 },
  async () => {
    const tlsFiles = syntheticTlsFiles();
    let requests = 0;
    const server = createServer(
      { key: readFileSync(tlsFiles.key), cert: readFileSync(tlsFiles.cert) },
      (_request, response) => {
        requests++;
        response.writeHead(201, { "content-type": "application/json" });
        response.end(
          JSON.stringify({
            agentId: crypto.randomUUID(),
            certificatePem: "fixture",
            issuerCertificatePem: "fixture",
          }),
        );
      },
    );
    try {
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const address = server.address();
      if (!address || typeof address === "string")
        throw new Error("Synthetic TLS fixture unavailable");
      const token = randomBytes(32).toString("base64url");
      const child = spawn(process.execPath, [transportProbe], {
        cwd: root,
        stdio: ["pipe", "pipe", "pipe"],
        env: {
          PATH: "/usr/bin:/bin",
          NODE_OPTIONS: `--import=${preload}`,
          NODE_EXTRA_CA_CERTS: tlsFiles.cert,
          HOST_TEST_PORT: String(address.port),
        },
      });
      const timer = setTimeout(() => child.kill("SIGKILL"), 5000);
      child.stdin.end(`https://enroll.example/connect#${token}\n`);
      try {
        const [code] = await once(child, "close");
        expect(code).toBe(0);
        expect(requests).toBe(1);
        expect(child.spawnargs.join(" ").includes(token)).toBe(false);
      } finally {
        clearTimeout(timer);
      }
    } finally {
      server.closeAllConnections();
      if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(tlsFiles.dir, { recursive: true, force: true });
    }
  },
);

test(
  "source Agent Host hides input and recovers a durable pending key with a new link",
  { timeout: 30_000 },
  async () => {
    await runDurableCase(sourceEntry);
  },
);
