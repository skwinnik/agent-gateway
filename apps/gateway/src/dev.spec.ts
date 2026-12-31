import { once } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { join } from "node:path";
import { tmpdir, userInfo } from "node:os";
import { subprotocol } from "@agent-gateway/protocol";
import { expect, test } from "vite-plus/test";
import { WebSocket } from "ws";
import { localTLS } from "../../daemon/src/certificate";
import { api } from "./contract";
import { startDevelopment } from "./dev";

test("development serves the dashboard and API together and rotates local daemon trust on restart", async ({
  onTestFinished,
}) => {
  const homedir = mkdtempSync(join(tmpdir(), "gateway-dev-"));
  onTestFinished(() => rmSync(homedir, { recursive: true }));
  const dir = join(homedir, ".agent-gateway-server");
  const directory = join(homedir, "apps/gateway/src");
  const daemon = join(homedir, "apps/daemon/dist");
  mkdirSync(daemon, { recursive: true });
  writeFileSync(join(daemon, "index.mjs"), "");
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = (probe.address() as AddressInfo).port;
  probe.close();
  const pem = join(dir, `loopback-127.0.0.1-${port}.pem`);
  const config = { storage: dir, source: directory, port, managementPort: 0 };
  let previous: string | undefined;
  for (const first of [true, false]) {
    const app = await startDevelopment(config);
    try {
      expect(app.http.address()).toMatchObject({ address: "127.0.0.1" });
      const base = `http://127.0.0.1:${(app.http.address() as AddressInfo).port}`;
      const page = await (await fetch(base, { headers: { Accept: "text/html" } })).text();
      expect(page).toContain("/@vite/client");
      expect(page).toContain("/src/main.tsx");
      expect(
        await (await fetch(base + "/docs", { headers: { Accept: "text/html" } })).text(),
      ).toContain("/src/reference.ts");
      expect((await fetch(base + "/api/missing")).status).toBe(404);
      expect((await fetch(base + "/", { headers: { Origin: "https://example.com" } })).status).toBe(
        403,
      );
      const list = api.list.result.parse(await (await fetch(base + api.list.path)).json());
      expect(list.daemons).toHaveLength(first ? 0 : 1);
      if (first) {
        const response = await fetch(base + api.create.path, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: "Local", mode: "run" }),
        });
        const { command } = api.create.result.parse(await response.json());
        expect(command).toContain(`node '${daemon}/index.mjs' run --url '${app.url}'`);
        expect(command).not.toContain("CERT");
      }
      const cert = readFileSync(pem, "utf8");
      expect(cert).not.toBe(previous);
      previous = cert;
      expect(cert).not.toContain("PRIVATE KEY");
      expect(statSync(pem).mode & 0o777).toBe(0o600);
      const tls = localTLS(app.url, { homedir, uid: userInfo().uid });
      expect(tls?.ca).toBe(cert);
      const ws = new WebSocket(app.url, subprotocol, tls);
      try {
        await once(ws, "open");
        expect(ws.protocol).toBe(subprotocol);
      } finally {
        ws.terminate();
      }
    } finally {
      await app.close();
    }
    expect(existsSync(pem)).toBe(false);
    expect(existsSync(join(dir, "admin.sock"))).toBe(false);
  }
}, 15000);
