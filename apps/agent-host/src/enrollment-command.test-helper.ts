import { expect } from "vite-plus/test";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer } from "node:https";
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { once } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import * as asn1js from "asn1js";
import { CertificationRequest } from "pkijs";
import { pemDecode } from "./host-identity.ts";
import { certificateFixture } from "./synthetic-certificate.test-fixture.ts";

export const root = fileURLToPath(new URL("../../../", import.meta.url));
export const sourceEntry = join(root, "apps/agent-host/src/index.ts");
const preload = join(root, "apps/agent-host/src/tcp-fixture.test-entry.ts");
const ptyHelper = join(root, "apps/agent-host/src/pty-connect.test-helper.py");

export function syntheticTlsFiles(): { dir: string; key: string; cert: string } {
  const dir = mkdtempSync(join(tmpdir(), "cli-tls-"));
  chmodSync(dir, 0o700);
  const key = join(dir, "server.key");
  const cert = join(dir, "server.crt");
  const result = spawnSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "ec",
      "-pkeyopt",
      "ec_paramgen_curve:P-256",
      "-nodes",
      "-keyout",
      key,
      "-out",
      cert,
      "-subj",
      "/CN=enroll.example",
      "-addext",
      "subjectAltName=DNS:enroll.example",
      "-addext",
      "basicConstraints=critical,CA:TRUE",
      "-days",
      "1",
    ],
    { timeout: 5000, stdio: "ignore" },
  );
  if (result.status !== 0) throw new Error("Synthetic TLS fixture unavailable");
  return { dir, key, cert };
}

export async function ptyConnect(
  entry: string,
  stateDir: string,
  link: string,
  port: number,
  caFile: string,
  extraEnvironment: Readonly<Record<string, string>> = {},
): Promise<{ code: number; output: string; argv: string[] }> {
  const child = spawn("python3", [ptyHelper, process.execPath, entry, stateDir], {
    cwd: entry === sourceEntry ? root : dirname(entry),
    detached: true,
    stdio: ["pipe", "pipe", "pipe"],
    env: {
      PATH: "/usr/bin:/bin",
      NODE_OPTIONS: `--import=${preload}`,
      NODE_EXTRA_CA_CERTS: caFile,
      HOST_TEST_PORT: String(port),
      ...extraEnvironment,
    },
  });
  let output = "";
  const timer = setTimeout(() => {
    if (child.pid) process.kill(-child.pid, "SIGKILL");
  }, 12_000);
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", (part: string) => {
      output += part;
      if (output.length > 8192 && child.pid) process.kill(-child.pid, "SIGKILL");
    });
  child.stdin.end(`${link}\n`);
  try {
    const [code] = await once(child, "close");
    return { code: typeof code === "number" ? code : 1, output, argv: child.spawnargs };
  } finally {
    clearTimeout(timer);
    child.stdin.destroy();
    if (child.pid) {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {
        /* Process group exited. */
      }
    }
  }
}

export async function runDurableCase(entry: string): Promise<void> {
  const tlsFiles = syntheticTlsFiles();
  const stateDir = mkdtempSync(join(tmpdir(), "host-state-"));
  chmodSync(stateDir, 0o700);
  const seenSpki: string[] = [];
  let requests = 0;
  let acknowledge = false;
  let signedId: string | undefined;
  const server = createServer(
    { key: readFileSync(tlsFiles.key), cert: readFileSync(tlsFiles.cert) },
    (request: IncomingMessage, response: ServerResponse) => {
      requests++;
      if (
        request.method !== "POST" ||
        request.url !== "/api/agent/register" ||
        request.headers.host !== "enroll.example"
      ) {
        response.writeHead(404);
        response.end();
        return;
      }
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        void (async () => {
          const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          if (
            typeof parsed !== "object" ||
            parsed === null ||
            Array.isArray(parsed) ||
            !("csrPem" in parsed) ||
            typeof parsed.csrPem !== "string"
          )
            throw new Error("Invalid synthetic request");
          const csrDer = pemDecode("CERTIFICATE REQUEST", parsed.csrPem, 6_000);
          const csr = new CertificationRequest({ schema: asn1js.fromBER(csrDer).result });
          if (!(await csr.verify())) throw new Error("Invalid synthetic request");
          seenSpki.push(
            Buffer.from(csr.subjectPublicKeyInfo.toSchema().toBER(false)).toString("hex"),
          );
          if (!acknowledge) {
            response.destroy();
            return;
          }
          const fixture = await certificateFixture(parsed.csrPem);
          signedId = fixture.response.agentId;
          response.writeHead(201, { "content-type": "application/json" });
          response.end(JSON.stringify(fixture.response));
        })().catch(() => response.destroy());
      });
    },
  );
  try {
    const initialized = spawnSync(
      process.execPath,
      [entry, "storage", "init", "--state-dir", stateDir],
      {
        cwd: entry === sourceEntry ? root : dirname(entry),
        timeout: 5000,
        encoding: "utf8",
        env: { PATH: "/usr/bin:/bin" },
      },
    );
    expect(initialized.status).toBe(0);
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Synthetic TLS fixture unavailable");
    const firstToken = randomBytes(32).toString("base64url");
    const firstLink = `https://enroll.example/connect#${firstToken}`;
    const first = await ptyConnect(entry, stateDir, firstLink, address.port, tlsFiles.cert);
    expect(first.argv.join(" ").includes(firstToken)).toBe(false);
    expect(first.output.includes(firstToken)).toBe(false);
    expect(first.output.includes(firstLink)).toBe(false);
    expect(first.output.includes("PRIVATE KEY")).toBe(false);
    expect(first.code).toBe(1);
    expect(first.output.includes("Enrollment link: ")).toBe(true);
    expect(first.output.includes("pending")).toBe(true);
    const dataFiles = readdirSync(stateDir).filter((name) => name.startsWith("state.sqlite"));
    expect(dataFiles.length).toBeGreaterThan(0);
    for (const file of dataFiles) {
      expect(statSync(join(stateDir, file)).mode & 0o077).toBe(0);
      expect(readFileSync(join(stateDir, file)).includes(Buffer.from(firstToken))).toBe(false);
    }
    const wrongLink = `https://other.example/connect#${randomBytes(32).toString("base64url")}`;
    const wrongOrigin = await ptyConnect(entry, stateDir, wrongLink, address.port, tlsFiles.cert);
    expect(wrongOrigin.code).toBe(1);
    expect(wrongOrigin.output.includes("Enrollment link: ")).toBe(true);
    expect(wrongOrigin.output.includes(wrongLink)).toBe(false);
    expect(requests).toBe(1);
    acknowledge = true;
    const secondToken = randomBytes(32).toString("base64url");
    const second = await ptyConnect(
      entry,
      stateDir,
      `https://enroll.example/connect#${secondToken}`,
      address.port,
      tlsFiles.cert,
    );
    expect(second.argv.join(" ").includes(secondToken)).toBe(false);
    expect(second.output.includes(secondToken)).toBe(false);
    expect(second.output.includes("PRIVATE KEY")).toBe(false);
    expect(second.code).toBe(0);
    expect(second.output.includes("Enrollment link: ")).toBe(true);
    expect(seenSpki.length).toBe(2);
    expect(seenSpki[0]).toBe(seenSpki[1]);
    const started = spawnSync(process.execPath, [entry, "start", "--state-dir", stateDir], {
      cwd: entry === sourceEntry ? root : dirname(entry),
      timeout: 5000,
      encoding: "utf8",
      env: { PATH: "/usr/bin:/bin" },
    });
    expect(started.status).toBe(0);
    expect(signedId).toBeDefined();
    expect(started.stdout).toBe(`Agent ready: ${signedId}\n`);
    expect(requests).toBe(2);
    const retryLink = `https://enroll.example/connect#${randomBytes(32).toString("base64url")}`;
    const enrolledRetry = await ptyConnect(entry, stateDir, retryLink, address.port, tlsFiles.cert);
    expect(enrolledRetry.code).toBe(1);
    expect(enrolledRetry.output.includes("Enrollment link: ")).toBe(true);
    expect(enrolledRetry.output.includes(retryLink)).toBe(false);
    expect(requests).toBe(2);
  } finally {
    server.closeAllConnections();
    if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(tlsFiles.dir, { recursive: true, force: true });
    rmSync(stateDir, { recursive: true, force: true });
  }
}
