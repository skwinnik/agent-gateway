import { beforeAll, expect, test } from "vite-plus/test";
import { createServer as createHttpsServer } from "node:https";
import { request as httpRequest } from "node:http";
import { createHash, X509Certificate } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { withAdministration } from "./administrative-scenarios.mjs";

// Run only in the coordinator's loopback-only browser namespace.
const origin = "https://console.example.test";
const channelHost = "channels.example.test";
const paths = new Set([
  "/",
  "/assets/admin.css",
  "/assets/admin.js",
  "/assets/gate.svg",
  "/api/admin/status",
  "/api/admin/registry",
  "/api/admin/registry/links",
  "/api/admin/channels",
  "/api/admin/channels/create",
  "/api/admin/channels/state",
  "/api/admin/channels/credential/rotate",
  "/api/admin/chats/create",
  "/api/admin/chats/page",
  "/api/admin/chats/grants/replace",
]);
const viewports = [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
];
const privateRoot = process.env.SMOKE_PRIVATE_DIR;
const target = process.env.SMOKE_TARGET;
let chromium;
beforeAll(() => {
  expect(privateRoot && isAbsolute(privateRoot), "private fixture directory").toBe(true);
  expect(target === "source" || target === "package", "gateway fixture target").toBe(true);
  expect(/^[a-f0-9]{40}$/.test(process.env.SMOKE_REVISION ?? ""), "baked revision").toBe(true);
  if (target === "source") expect(process.env.SMOKE_ENTRY).toBeUndefined();
  else expect(process.env.SMOKE_ENTRY && isAbsolute(process.env.SMOKE_ENTRY)).toBe(true);
  expect(process.env.STORAGE_BUNDLES).toBeUndefined();
  expect(process.env.SMOKE_PLAYWRIGHT && isAbsolute(process.env.SMOKE_PLAYWRIGHT)).toBe(true);
  expect(process.env.SMOKE_CHROMIUM && isAbsolute(process.env.SMOKE_CHROMIUM)).toBe(true);
  ({ chromium } = createRequire(import.meta.url)(process.env.SMOKE_PLAYWRIGHT));
});
class FixtureError extends Error {}
function verify(ok, label) {
  if (!ok) throw new FixtureError(label);
}
function methodFor(path) {
  return path === "/api/admin/channels" ||
    path === "/api/admin/registry" ||
    path === "/api/admin/status" ||
    path === "/" ||
    path.startsWith("/assets/")
    ? "GET"
    : "POST";
}
function certificate(dir) {
  const key = join(dir, "tls.key");
  const cert = join(dir, "tls.crt");
  const child = spawnSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "ec",
      "-pkeyopt",
      "ec_paramgen_curve:P-256",
      "-sha256",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=console.example.test",
      "-addext",
      "subjectAltName=DNS:console.example.test",
      "-keyout",
      key,
      "-out",
      cert,
    ],
    { cwd: dir, timeout: 5000, stdio: "ignore" },
  );
  verify(child.status === 0, "synthetic TLS certificate creation");
  return { key, cert };
}
async function upstream(
  path,
  method,
  headers = {},
  body = Buffer.alloc(0),
  host = "console.example.test",
) {
  return await new Promise((resolve, reject) => {
    let settled = false;
    const fail = (reason) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      request.destroy();
      reject(new FixtureError(reason));
    };
    const deadline = setTimeout(() => fail("gateway request deadline"), 5000);
    const request = httpRequest(
      {
        hostname: "127.0.0.1",
        port: 8080,
        path,
        method,
        headers: {
          Host: host,
          ...headers,
          ...(method === "GET" ? {} : { "Content-Length": String(body.length) }),
          Connection: "close",
        },
      },
      (response) => {
        const chunks = [];
        let size = 0;
        response.on("data", (chunk) => {
          size += chunk.length;
          if (size > (path === "/assets/admin.js" ? 2 * 1024 * 1024 : 128 * 1024))
            fail("gateway response body bound");
          else chunks.push(chunk);
        });
        response.on("end", () => {
          if (!response.complete) return fail("gateway incomplete response");
          if (settled) return;
          settled = true;
          clearTimeout(deadline);
          resolve({
            status: response.statusCode,
            headers: response.headers,
            body: Buffer.concat(chunks),
          });
        });
        response.on("aborted", () => fail("gateway response aborted"));
        response.on("error", () => fail("gateway response transport"));
      },
    );
    request.on("error", () => fail("gateway request transport"));
    request.end(body);
  });
}
async function bridge(gatewayForRequest, mode) {
  verify(privateRoot && isAbsolute(privateRoot), "private fixture directory");
  const dir = await mkdtemp(join(privateRoot, "channel-browser-"));
  let files, cert, key, spki;
  try {
    files = certificate(dir);
    cert = await readFile(files.cert);
    key = await readFile(files.key);
    spki = createHash("sha256")
      .update(new X509Certificate(cert).publicKey.export({ type: "spki", format: "der" }))
      .digest("base64");
  } catch {
    await rm(dir, { recursive: true, force: true });
    throw new Error("Synthetic TLS setup failed");
  }
  const sockets = new Set();
  const seen = [];
  let fault = false;
  let faultStage = "none";
  let invitation = null;
  let bearer = null;
  let previousBearer = null;
  let gate = null;
  const heldResponses = new Set();
  const tls = createHttpsServer({ cert, key }, async (request, response) => {
    let handlingStage = "request boundary";
    try {
      const path = request.url;
      verify(paths.has(path) && request.headers.host === "console.example.test", "browser target");
      verify(
        request.rawHeaders.filter(
          (value, index) => index % 2 === 0 && value.toLowerCase() === "host",
        ).length === 1,
        "single Host",
      );
      verify(
        !request.headers.cookie &&
          !request.headers.authorization &&
          !request.headers["cf-access-jwt-assertion"],
        "browser credentials",
      );
      verify(!request.headers["transfer-encoding"] && !request.headers.expect, "browser transport");
      verify(request.method === methodFor(path), "browser method");
      if (request.method === "POST") {
        verify(request.headers.origin === origin, "browser Origin");
        verify(
          request.rawHeaders.filter(
            (value, index) => index % 2 === 0 && value.toLowerCase() === "origin",
          ).length === 1,
          "single Origin",
        );
      }
      const chunks = [];
      let size = 0;
      for await (const chunk of request) {
        size += chunk.length;
        verify(size <= 64 * 1024, "browser body bound");
        chunks.push(chunk);
      }
      const gateway = gatewayForRequest();
      handlingStage = "gateway authentication";
      verify(gateway, "gateway fixture ready");
      const headers = {
        "Cf-Access-Jwt-Assertion":
          mode === "denied" && path === "/api/admin/channels"
            ? gateway.other.assertion()
            : gateway.key.assertion(),
      };
      if (request.method === "POST") {
        headers.Origin = request.headers.origin;
        headers["Content-Type"] = request.headers["content-type"];
      }
      handlingStage = "gateway response";
      const result = await upstream(path, request.method, headers, Buffer.concat(chunks));
      verify(
        result.headers.location === undefined && result.headers["cache-control"] === "no-store",
        "gateway response boundary",
      );
      if (path === "/api/admin/registry/links" && result.status === 200) {
        const value = JSON.parse(result.body.toString());
        verify(typeof value.url === "string", "invitation shape");
        invitation = new URL(value.url).hash.slice(1);
        verify(/^[A-Za-z0-9_-]{43}$/.test(invitation), "invitation token shape");
      }
      if (path === "/api/admin/channels/credential/rotate" && result.status === 200) {
        const value = JSON.parse(result.body.toString());
        verify(
          typeof value.bearer === "string" && /^[A-Za-z0-9_-]{43}$/.test(value.bearer),
          "bearer shape",
        );
        previousBearer = bearer;
        bearer = value.bearer;
      }
      seen.push({ path, status: result.status, method: request.method });
      handlingStage = "browser delivery";
      if (gate?.path === path) {
        const held = gate;
        gate = null;
        held.reached();
        await held.wait;
        heldResponses.delete(held);
      }
      if (response.destroyed) return;
      response.writeHead(result.status, {
        "content-type": result.headers["content-type"] ?? "text/plain",
        "content-length": String(result.body.length),
        "cache-control": "no-store",
        "content-security-policy":
          "default-src 'self'; connect-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'",
      });
      response.end(result.body);
    } catch (error) {
      fault = true;
      faultStage = `${handlingStage}: ${error instanceof FixtureError ? error.message : "proxy operation"}${paths.has(request.url) ? ` ${request.url}` : ""}`;
      if (!response.headersSent)
        response.writeHead(502, { "cache-control": "no-store", "content-length": "0" }).end();
      else response.destroy();
    }
  });
  tls.requestTimeout = 5000;
  tls.headersTimeout = 5000;
  tls.setTimeout(8000, (socket) => socket.destroy());
  tls.on("secureConnection", (socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  try {
    await new Promise((resolve, reject) => {
      tls.once("error", reject);
      tls.listen(0, "127.0.0.1", resolve);
    });
  } catch {
    await rm(dir, { recursive: true, force: true });
    throw new Error("Synthetic TLS listen failed");
  }
  return {
    port: tls.address().port,
    spki,
    seen,
    hold(path) {
      verify(!gate, "single delayed response");
      let reached, release;
      const arrived = new Promise((resolve) => {
        reached = resolve;
      });
      const wait = new Promise((resolve) => {
        release = resolve;
      });
      gate = { path, reached, wait, release };
      heldResponses.add(gate);
      return { arrived, release };
    },
    async enroll() {
      verify(typeof invitation === "string", "fresh invitation available");
      const keyPath = join(dir, "agent.key");
      const csrPath = join(dir, "agent.csr");
      const child = spawnSync(
        "openssl",
        [
          "req",
          "-new",
          "-newkey",
          "ec",
          "-pkeyopt",
          "ec_paramgen_curve:P-256",
          "-sha256",
          "-nodes",
          "-subj",
          "/",
          "-config",
          "/dev/null",
          "-keyout",
          keyPath,
          "-out",
          csrPath,
        ],
        { cwd: dir, timeout: 5000, stdio: "ignore" },
      );
      verify(child.status === 0, "synthetic CSR creation");
      const csrPem = await readFile(csrPath, "utf8");
      const token = invitation;
      invitation = null;
      const result = await upstream(
        "/api/agent/register",
        "POST",
        { "Content-Type": "application/json" },
        Buffer.from(JSON.stringify({ token, csrPem })),
        "agents.example.test",
      );
      verify(result.status === 201, "synthetic agent registration");
      const value = JSON.parse(result.body.toString());
      verify(typeof value.agentId === "string", "agent identity shape");
      return value.agentId;
    },
    async check(agentId, chatId, expected, allowed = true, old = false) {
      const token = old ? previousBearer : bearer;
      verify(typeof token === "string", "bearer available for policy check");
      const result = await upstream(
        "/api/channel/access/check",
        "POST",
        { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        Buffer.from(JSON.stringify({ destination: chatId, agentId })),
        channelHost,
      );
      verify(result.status === expected, "adapter status");
      if (expected === 200) {
        const value = JSON.parse(result.body.toString());
        verify(
          Object.keys(value).length === 1 && value.allowed === allowed,
          "adapter policy result",
        );
      } else verify(result.body.length === 0, "adapter denial body");
    },
    async setState(id, enabled) {
      const gateway = gatewayForRequest();
      verify(gateway, "gateway fixture ready");
      const result = await upstream(
        "/api/admin/channels/state",
        "POST",
        {
          "Cf-Access-Jwt-Assertion": gateway.key.assertion(),
          Origin: origin,
          "Content-Type": "application/json",
        },
        Buffer.from(JSON.stringify({ id, enabled })),
      );
      verify(result.status === 200, "direct committed state change");
    },
    verify() {
      verify(!fault, "local browser proxy");
    },
    diagnostic() {
      return `${faultStage}; ${seen.map(({ path, status }) => `${path}:${status}`).join(",")}`;
    },
    async close() {
      invitation = null;
      bearer = null;
      previousBearer = null;
      for (const held of heldResponses) held.release();
      heldResponses.clear();
      gate = null;
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => tls.close(resolve));
      await rm(dir, { recursive: true, force: true });
    },
  };
}
async function press(page, button) {
  await button.focus();
  await page.keyboard.press("Enter");
}
async function fit(page, locator) {
  await locator.scrollIntoViewIfNeeded();
  verify(
    await locator.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return (
        rect.width > 0 &&
        rect.height > 0 &&
        rect.left >= 0 &&
        rect.right <= innerWidth &&
        rect.top >= 0 &&
        rect.top < innerHeight &&
        document.documentElement.scrollWidth <= innerWidth
      );
    }),
    "responsive visible control",
  );
  await locator.focus();
  verify(
    await locator.evaluate(
      (element) => document.activeElement === element && element.matches(":focus-visible"),
    ),
    "visible keyboard focus",
  );
}
async function createChannel(page) {
  await page.getByRole("textbox", { name: "Channel ID" }).fill("alpha");
  await press(page, page.getByRole("button", { name: "Create enabled channel" }));
  await page.getByRole("button", { name: "Rotate credential for alpha" }).waitFor();
  await page.getByText("alpha", { exact: true }).first().waitFor();
}
async function createAgent(page, proxy) {
  await press(page, page.getByRole("button", { name: "Issue link" }));
  await page.getByRole("textbox", { name: "Enrollment link" }).waitFor();
  const agentId = await proxy.enroll();
  await press(page, page.getByRole("button", { name: "Refresh registry" }));
  await page.getByText(agentId).waitFor();
  return agentId;
}
for (const viewport of viewports) {
  for (const mode of ["operations", "denied", "lifecycle", "delayed"]) {
    test(`channel browser ${viewport.width} ${mode}`, async () => {
      let gateway = null,
        proxy,
        browser;
      let stage = "bridge";
      try {
        proxy = await bridge(() => gateway, mode);
        stage = "chromium launch";
        browser = await chromium.launch({
          executablePath: process.env.SMOKE_CHROMIUM,
          headless: true,
          chromiumSandbox: true,
          timeout: 10000,
          args: [
            "--no-proxy-server",
            `--host-resolver-rules=MAP console.example.test:443 127.0.0.1:${proxy.port}`,
            `--ignore-certificate-errors-spki-list=${proxy.spki}`,
          ],
        });
        stage = "gateway startup";
        await withAdministration(
          async (activeGateway) => {
            stage = "browser context";
            gateway = activeGateway;
            const context = await browser.newContext({
              viewport,
              serviceWorkers: "block",
              reducedMotion: "reduce",
            });
            try {
              const violations = [],
                requests = [],
                denials = [];
              await context.addInitScript(() => {
                const forbidden = () => {
                  throw new Error("Browser storage is forbidden");
                };
                Storage.prototype.setItem = forbidden;
                Object.defineProperty(document, "cookie", { get: forbidden, set: forbidden });
                if (indexedDB) indexedDB.open = forbidden;
              });
              await context.route("**/*", async (route) => {
                const request = route.request();
                const url = new URL(request.url());
                if (
                  url.origin !== origin ||
                  !paths.has(url.pathname) ||
                  url.search ||
                  url.hash ||
                  request.method() !== methodFor(url.pathname) ||
                  request.redirectedFrom()
                ) {
                  violations.push("unexpected browser request");
                  await route.abort();
                } else await route.continue();
              });
              context.on("request", (request) => {
                requests.push(new URL(request.url()).pathname);
              });
              const page = await context.newPage();
              page.setDefaultTimeout(5000);
              page.on("pageerror", () => violations.push("browser page error"));
              page.on("console", (message) => {
                if (message.type() !== "error" && message.type() !== "warning") return;
                if (
                  mode === "denied" &&
                  message.type() === "error" &&
                  message.location().url === origin + "/api/admin/channels" &&
                  /^Failed to load resource: the server responded with a status of 403 \(Forbidden\)$/.test(
                    message.text(),
                  )
                )
                  return;
                violations.push("browser console error or warning");
              });
              page.on("response", (response) => {
                if (response.status() === 403 && response.url() === origin + "/api/admin/channels")
                  denials.push(true);
                else if (response.status() >= 400) violations.push("unexpected browser response");
              });
              stage = "initial navigation";
              await page.goto(origin, { waitUntil: "networkidle", timeout: 5000 });
              stage = "initial UI";
              await page.getByRole("heading", { name: "Channels and chats" }).waitFor();
              if (mode === "denied") {
                stage = "denied UI";
                await page.getByText("Channels unavailable. Refresh to try again.").waitFor();
                verify(
                  (await page.getByRole("textbox", { name: "Channel ID" }).count()) === 0,
                  "denied data hidden",
                );
                verify(denials.length === 1, "exact Access denial");
                verify(
                  !proxy.seen.some((item) => item.path === "/api/admin/channels/create"),
                  "denial has no mutation",
                );
              } else {
                await page.getByText("No channels registered.").waitFor();
                verify(
                  await page.getByText(process.env.SMOKE_REVISION).isVisible(),
                  "baked revision rendered",
                );
                await fit(page, page.getByRole("textbox", { name: "Channel ID" }));
                if (mode === "operations") {
                  stage = "channel operations";
                  const agentId = await createAgent(page, proxy);
                  await createChannel(page);
                  await press(
                    page,
                    page.getByRole("button", { name: "Rotate credential for alpha" }),
                  );
                  const secret = page.getByRole("textbox", { name: "Bearer for alpha" });
                  await secret.waitFor();
                  await fit(page, secret);
                  await proxy.check(agentId, "chat.1", 200, false);
                  await press(page, page.getByRole("button", { name: "Clear bearer" }));
                  verify((await secret.count()) === 0, "one-time secret cleared");
                  await press(page, page.getByRole("button", { name: "View chats for alpha" }));
                  await page.getByRole("textbox", { name: "New chat ID" }).fill("chat.1");
                  await press(page, page.getByRole("button", { name: "Create chat" }));
                  const grants = page.getByRole("textbox", {
                    name: "Agent UUID grants for chat.1 (one per line)",
                  });
                  await grants.waitFor();
                  await fit(page, grants);
                  await grants.fill(agentId);
                  await press(page, page.getByRole("button", { name: "Save grants for chat.1" }));
                  await page.getByText("1 agent grants").waitFor();
                  await proxy.check(agentId, "chat.1", 200);
                  await press(page, page.getByRole("button", { name: "Disable channel alpha" }));
                  await page.getByText("Disabled · Credential set").waitFor();
                  await proxy.check(agentId, "chat.1", 401);
                  await press(page, page.getByRole("button", { name: "Enable channel alpha" }));
                  await page.getByText("Enabled · Credential set").waitFor();
                  await proxy.check(agentId, "chat.1", 200);
                  await press(
                    page,
                    page.getByRole("button", { name: "Rotate credential for alpha" }),
                  );
                  await secret.waitFor();
                  await proxy.check(agentId, "chat.1", 401, true, true);
                  await proxy.check(agentId, "chat.1", 200);
                  await press(page, page.getByRole("button", { name: "Refresh channels" }));
                  verify((await secret.count()) === 0, "refresh cleared bearer");
                  verify((await grants.inputValue()) === agentId, "grants persisted");
                } else if (mode === "lifecycle") {
                  stage = "channel lifecycle";
                  await createChannel(page);
                  await press(
                    page,
                    page.getByRole("button", { name: "Rotate credential for alpha" }),
                  );
                  const secret = page.getByRole("textbox", { name: "Bearer for alpha" });
                  await secret.waitFor();
                  await page.getByRole("textbox", { name: "Channel ID" }).fill("draft");
                  await page.evaluate(() => {
                    Object.defineProperty(document, "hidden", {
                      configurable: true,
                      get: () => true,
                    });
                    document.dispatchEvent(new Event("visibilitychange"));
                  });
                  verify((await secret.count()) === 0, "hide clears bearer");
                  await page.evaluate(() => {
                    delete document.hidden;
                    document.dispatchEvent(new Event("visibilitychange"));
                  });
                  await page.getByRole("button", { name: "Rotate credential for alpha" }).waitFor();
                  verify(
                    (await page.getByRole("textbox", { name: "Channel ID" }).inputValue()) === "",
                    "hide clears draft",
                  );
                  await press(
                    page,
                    page.getByRole("button", { name: "Rotate credential for alpha" }),
                  );
                  await secret.waitFor();
                  await page.evaluate(() =>
                    window.dispatchEvent(new PageTransitionEvent("pagehide")),
                  );
                  verify((await secret.count()) === 0, "pagehide clears bearer");
                  await page.evaluate(() =>
                    window.dispatchEvent(new PageTransitionEvent("pageshow")),
                  );
                  await page.getByRole("button", { name: "Rotate credential for alpha" }).waitFor();
                  await page.evaluate(() => history.pushState({}, "", "#returned"));
                  await page.goBack({ waitUntil: "domcontentloaded" });
                  await page.getByRole("button", { name: "Rotate credential for alpha" }).waitFor();
                  verify((await secret.count()) === 0, "history return clears bearer");
                  await page.getByRole("textbox", { name: "Channel ID" }).fill("draft");
                  await page.reload({ waitUntil: "networkidle" });
                  verify(
                    (await page.getByRole("textbox", { name: "Channel ID" }).inputValue()) === "",
                    "reload clears draft",
                  );
                } else {
                  stage = "delayed channel responses";
                  await createChannel(page);
                  const held = proxy.hold("/api/admin/channels/credential/rotate");
                  await press(
                    page,
                    page.getByRole("button", { name: "Rotate credential for alpha" }),
                  );
                  await held.arrived;
                  await page.evaluate(() =>
                    window.dispatchEvent(new PageTransitionEvent("pagehide")),
                  );
                  held.release();
                  await page.evaluate(() =>
                    window.dispatchEvent(new PageTransitionEvent("pageshow")),
                  );
                  await page.getByRole("button", { name: "Rotate credential for alpha" }).waitFor();
                  verify(
                    (await page.getByRole("textbox", { name: "Bearer for alpha" }).count()) === 0,
                    "late response cannot reveal bearer",
                  );
                  const superseded = proxy.hold("/api/admin/channels");
                  await press(page, page.getByRole("button", { name: "Refresh channels" }));
                  await superseded.arrived;
                  await proxy.setState("alpha", false);
                  await page.evaluate(() => window.dispatchEvent(new PopStateEvent("popstate")));
                  await page.getByText("Disabled · Credential set").waitFor();
                  superseded.release();
                  await page.waitForLoadState("networkidle");
                  verify(
                    (await page.getByText("Disabled · Credential set").isVisible()) &&
                      (await page.getByRole("textbox", { name: "Bearer for alpha" }).count()) === 0,
                    "superseded response cannot restore stale state or bearer",
                  );
                  await page.getByRole("textbox", { name: "Channel ID" }).fill("draft");
                  const unmount = proxy.hold("/api/admin/channels");
                  await press(page, page.getByRole("button", { name: "Refresh channels" }));
                  await unmount.arrived;
                  await page.close();
                  unmount.release();
                  verify(!proxy.seen.some((item) => item.status === 502), "unmount cleanup");
                }
              }
              stage = "browser boundary checks";
              verify(violations.length === 0, "browser request and console boundary");
              verify(requests.includes("/api/admin/channels"), "channel listing observed");
              if (!page.isClosed())
                verify(
                  await page.evaluate(
                    () =>
                      localStorage.length === 0 &&
                      sessionStorage.length === 0 &&
                      document.documentElement.scrollWidth <= innerWidth,
                  ),
                  "storage and responsive layout",
                );
              proxy.verify();
            } finally {
              await context.close();
              gateway = null;
            }
          },
          {
            configured: true,
            revision: process.env.SMOKE_REVISION,
            entry: target === "package" ? process.env.SMOKE_ENTRY : undefined,
            configuration: {
              GATEWAY_AGENT_ORIGIN: "https://agents.example.test",
              GATEWAY_CHANNEL_HOST: channelHost,
            },
          },
        );
      } catch (error) {
        const line = /channel\.smoke\.mjs:(\d+):\d+/.exec(error?.stack ?? "")?.[1];
        const label =
          error instanceof FixtureError ? error.message : "Channel browser fixture failed";
        throw new FixtureError(
          `${label} at ${stage}${line ? ` :${line}` : ""}; ${proxy?.diagnostic() ?? "no proxy"}`,
        );
      } finally {
        await browser?.close();
        await proxy?.close();
      }
    });
  }
}
