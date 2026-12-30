import { execFileSync } from "node:child_process";
import { once } from "node:events";
import type { IncomingHttpHeaders } from "node:http";
import type { Duplex } from "node:stream";
import { connect } from "node:tls";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished } from "vite-plus/test";
import { attach } from "../src/endpoint";
import { Store } from "../src/store";

export function certificate() {
  const dir = mkdtempSync(join(tmpdir(), "wss-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const config = join(dir, "openssl.cnf");
  const pem = join(dir, "cert.pem");
  const key = join(dir, "key.pem");
  writeFileSync(
    config,
    `[req]
distinguished_name=dn
prompt=no
x509_extensions=ext
[dn]
CN=localhost
[ext]
subjectAltName=IP:127.0.0.1,DNS:localhost,DNS:host.docker.internal,DNS:host.containers.internal
basicConstraints=critical,CA:TRUE
`,
  );
  execFileSync(
    "openssl",
    [
      "req",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-x509",
      "-days",
      "1",
      "-config",
      config,
      "-keyout",
      key,
      "-out",
      pem,
    ],
    { stdio: "ignore" },
  );
  return { dir, pem, cert: readFileSync(pem), key: readFileSync(key) };
}

export async function listen(server: Server, port = 0, host = "127.0.0.1") {
  server.listen(port, host);
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw Error("Expected TCP address");
  return address.port;
}

export async function gateway(options: Parameters<typeof attach>[3] = {}) {
  const tls = certificate();
  const server = createServer(tls);
  const store = new Store(join(tls.dir, "db"));
  const path = "/custom/daemon/ws";
  const sessions = attach(server, path, store, options);
  const port = await listen(server);
  onTestFinished(() => {
    sessions.close();
    server.close();
    store.close();
  });
  return { tls, server, store, sessions, port, path, url: "wss://127.0.0.1:" + port + path };
}

export async function proxy(g: Awaited<ReturnType<typeof gateway>>, host = "127.0.0.1") {
  const headers: IncomingHttpHeaders[] = [];
  const sockets = new Set<Duplex>();
  const server = createServer(g.tls);
  let status = 0;
  server.on("upgrade", (req, socket, head) => {
    headers.push(req.headers);
    if (status) {
      socket.end(
        "HTTP/1.1 " +
          status +
          " hidden-response\r\nLocation: /secret\r\nConnection: close\r\n\r\nhidden-body",
      );
      return;
    }
    const upstream = connect({ host: "127.0.0.1", port: g.port, ca: g.tls.cert });
    sockets.add(socket);
    socket.on("close", () => {
      sockets.delete(socket);
      upstream.destroy();
    });
    upstream.on("close", () => socket.destroy());
    upstream.on("error", () => socket.destroy());
    socket.on("error", () => upstream.destroy());
    const raw = req.rawHeaders;
    upstream.write("GET " + req.url + " HTTP/1.1\r\n");
    for (let i = 0; i < raw.length; i += 2) upstream.write(raw[i] + ": " + raw[i + 1] + "\r\n");
    upstream.write("\r\n");
    upstream.write(head);
    socket.pipe(upstream).pipe(socket);
  });
  const port = await listen(server, 0, host);
  function drop() {
    for (const socket of sockets) socket.destroy();
  }
  onTestFinished(() => {
    drop();
    server.close();
  });
  return {
    headers,
    drop,
    reject: (code: number) => (status = code),
    url: "wss://127.0.0.1:" + port + g.path,
  };
}
