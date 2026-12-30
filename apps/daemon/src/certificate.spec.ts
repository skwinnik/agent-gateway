import { execFileSync } from "node:child_process";
import { once } from "node:events";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  readFileSync,
} from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { connect, createServer } from "node:tls";
import { expect, test } from "vite-plus/test";
import { localTLS } from "./certificate";

test("only owner-only local files can supply a daemon trust anchor", ({ onTestFinished }) => {
  const homedir = mkdtempSync(join(tmpdir(), "daemon-"));
  onTestFinished(() => rmSync(homedir, { recursive: true }));
  const user = { uid: userInfo().uid, homedir };
  const url = "wss://localhost:8444/ws";
  const dir = join(homedir, ".agent-gateway-server");
  const path = join(dir, "loopback-localhost-8444.pem");
  expect(localTLS(url, user)).toBeUndefined();
  mkdirSync(dir, { mode: 0o700 });
  writeFileSync(path, "untrusted", { mode: 0o600 });
  expect(localTLS(url, { ...user, uid: user.uid + 1 })).toBeUndefined();
  expect(localTLS("wss://example.org:8444/ws", user)).toBeUndefined();
  expect(localTLS("wss://localhost:8445/ws", user)).toBeUndefined();
  chmodSync(dir, 0o755);
  expect(localTLS(url, user)).toBeUndefined();
  chmodSync(dir, 0o700);
  chmodSync(path, 0o644);
  expect(localTLS(url, user)).toBeUndefined();
  rmSync(path);
  symlinkSync(join(dir, "other.pem"), path);
  expect(localTLS(url, user)).toBeUndefined();
});

test("accepts a private issuer's exact leaf and checks the host on every connection", async ({
  onTestFinished,
}) => {
  const homedir = mkdtempSync(join(tmpdir(), "daemon-"));
  const user = { uid: userInfo().uid, homedir };
  const dir = join(homedir, ".agent-gateway-server");
  mkdirSync(dir, { mode: 0o700 });
  onTestFinished(() => rmSync(homedir, { recursive: true }));
  function openssl(...args: string[]) {
    execFileSync("openssl", args, { cwd: homedir, stdio: "ignore" });
  }
  openssl(
    "req",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-x509",
    "-keyout",
    "ca.key",
    "-out",
    "ca.pem",
    "-subj",
    "/CN=Test CA",
    "-days",
    "1",
  );
  openssl(
    "req",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-keyout",
    "leaf.key",
    "-out",
    "leaf.csr",
    "-subj",
    "/CN=localhost",
  );
  writeFileSync(join(homedir, "ext"), "subjectAltName=IP:127.0.0.1\n");
  openssl(
    "x509",
    "-req",
    "-in",
    "leaf.csr",
    "-CA",
    "ca.pem",
    "-CAkey",
    "ca.key",
    "-set_serial",
    "1",
    "-days",
    "1",
    "-extfile",
    "ext",
    "-out",
    "leaf.pem",
  );
  const server = createServer({
    key: readFileSync(join(homedir, "leaf.key")),
    cert: readFileSync(join(homedir, "leaf.pem")),
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    server.close();
  });
  const port = (server.address() as AddressInfo).port;
  const path = join(dir, `loopback-127.0.0.1-${port}.pem`);
  async function handshake(filename: string, servername?: string) {
    copyFileSync(join(homedir, filename), path);
    chmodSync(path, 0o600);
    const options = localTLS(`wss://127.0.0.1:${port}/ws`, user);
    const socket = connect({ host: "127.0.0.1", port, servername, ...options });
    try {
      await once(socket, "secureConnect");
      return socket.authorized;
    } finally {
      socket.destroy();
    }
  }
  await expect(handshake("leaf.pem")).resolves.toBe(true);
  await expect(handshake("leaf.pem", "wrong.example.org")).rejects.toThrow(/hostname|altname/i);
  await expect(handshake("ca.pem")).rejects.toThrow();
});
