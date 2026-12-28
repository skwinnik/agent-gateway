import { beforeAll, test, expect } from "vite-plus/test";
import { createServer as createHttpsServer } from "node:https";
import { request as httpRequest } from "node:http";
import { createHash, X509Certificate } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join, isAbsolute } from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { withAdministration } from "./administrative-scenarios.mjs";

// Invoke only in the coordinator's loopback-only browser namespace with the
// existing source/package gateway fixture prerequisites and private report path.
const origin = "https://console.example.test";
const paths = new Set([
  "/",
  "/assets/admin.css",
  "/assets/admin.js",
  "/assets/gate.svg",
  "/api/admin/status",
  "/api/admin/registry",
  "/api/admin/registry/defaults",
  "/api/admin/registry/links",
  "/api/admin/registry/links/revoke",
  "/api/admin/registry/agents/disable",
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
  if (target === "source")
    expect(process.env.SMOKE_ENTRY, "source fixture has no packed entry").toBeUndefined();
  else
    expect(
      process.env.SMOKE_ENTRY && isAbsolute(process.env.SMOKE_ENTRY),
      "packed gateway entry",
    ).toBe(true);
  expect(process.env.STORAGE_BUNDLES, "source fixture mode only").toBeUndefined();
  expect(
    process.env.SMOKE_PLAYWRIGHT && isAbsolute(process.env.SMOKE_PLAYWRIGHT),
    "Playwright entry",
  ).toBe(true);
  expect(
    process.env.SMOKE_CHROMIUM && isAbsolute(process.env.SMOKE_CHROMIUM),
    "Chromium entry",
  ).toBe(true);
  ({ chromium } = createRequire(import.meta.url)(process.env.SMOKE_PLAYWRIGHT));
});
function verify(ok, label) {
  if (!ok) throw new Error(label);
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
async function upstream(path, method, headers, body, host = "console.example.test") {
  return await new Promise((resolve, reject) => {
    let settled = false;
    const limit = path.startsWith("/api/") ? 128 * 1024 : 1024 * 1024;
    const fail = (message) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      request.destroy();
      reject(new Error(message));
    };
    const deadline = setTimeout(() => fail("gateway deadline"), 5000);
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
          if (size > limit) fail("gateway response exceeded limit");
          else chunks.push(chunk);
        });
        response.on("end", () => {
          if (!response.complete) return fail("gateway response truncated");
          if (settled) return;
          settled = true;
          clearTimeout(deadline);
          resolve({
            status: response.statusCode,
            headers: response.headers,
            body: Buffer.concat(chunks),
          });
        });
        response.on("aborted", () => fail("gateway response truncated"));
        response.on("close", () => {
          if (!response.complete) fail("gateway response truncated");
        });
        response.on("error", () => fail("gateway response failed"));
      },
    );
    request.on("error", () => fail("gateway request failed"));
    request.end(body);
  });
}
async function bridge(gatewayForRequest, mode) {
  verify(privateRoot && isAbsolute(privateRoot), "private fixture directory");
  const dir = await mkdtemp(join(privateRoot, "registry-browser-"));
  let cert;
  let key;
  let spki;
  try {
    const files = certificate(dir);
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
  let fault = null;
  let issuedToken = null;
  const tls = createHttpsServer({ cert, key }, async (request, response) => {
    try {
      const path = request.url;
      const hostHeaders = request.rawHeaders.filter(
        (value, index) => index % 2 === 0 && value.toLowerCase() === "host",
      );
      verify(
        paths.has(path) &&
          hostHeaders.length === 1 &&
          request.headers.host === "console.example.test",
        "browser target",
      );
      verify(
        !request.headers.cookie &&
          !request.headers.authorization &&
          !request.headers["cf-access-jwt-assertion"],
        "browser credentials",
      );
      verify(!request.headers["transfer-encoding"] && !request.headers.expect, "browser transport");
      const mutation = methodFor(path) !== "GET";
      verify(request.method === methodFor(path), "browser method");
      if (mutation) verify(request.headers.origin === origin, "browser-generated Origin");
      if (mutation)
        verify(
          request.rawHeaders.filter(
            (value, index) => index % 2 === 0 && value.toLowerCase() === "origin",
          ).length === 1,
          "single browser Origin",
        );
      const chunks = [];
      let size = 0;
      for await (const chunk of request) {
        size += chunk.length;
        verify(size <= 4096, "browser body bound");
        chunks.push(chunk);
      }
      const body = Buffer.concat(chunks);
      const gateway = gatewayForRequest();
      verify(gateway, "gateway fixture ready");
      const forwarded = {};
      forwarded["Cf-Access-Jwt-Assertion"] =
        path === "/api/admin/registry" && mode === "expired"
          ? gateway.key.assertion({ exp: Math.floor(Date.now() / 1000) - 1 })
          : path === "/api/admin/registry" && mode === "wrong"
            ? gateway.other.assertion()
            : gateway.key.assertion();
      if (mutation) {
        if (mode !== "missing-origin")
          forwarded.Origin =
            mode === "wrong-origin" ? "https://other.example.test" : request.headers.origin;
        forwarded["Content-Type"] = request.headers["content-type"];
      }
      const result = await upstream(path, request.method, forwarded, body);
      if (path === "/api/admin/registry/links" && result.status === 200) {
        const value = JSON.parse(result.body.toString());
        verify(typeof value.url === "string", "issue response shape");
        issuedToken = new URL(value.url).hash.slice(1);
        verify(/^[A-Za-z0-9_-]{43}$/.test(issuedToken), "issue token shape");
      }
      verify(
        result.headers.location === undefined && result.headers["cache-control"] === "no-store",
        "gateway response boundary",
      );
      seen.push({ path, status: result.status, method: request.method });
      response.writeHead(result.status, {
        "content-type": result.headers["content-type"] ?? "text/plain",
        "content-length": String(result.body.length),
        "cache-control": "no-store",
        "content-security-policy":
          "default-src 'self'; connect-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'",
      });
      response.end(result.body);
    } catch {
      fault ??= new Error("local browser proxy failed");
      response.writeHead(502, { "cache-control": "no-store", "content-length": "0" }).end();
    }
  });
  tls.requestTimeout = 5000;
  tls.headersTimeout = 5000;
  tls.setTimeout(5000, (socket) => socket.destroy());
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
    async enroll() {
      verify(typeof issuedToken === "string", "fresh invitation available");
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
      const body = Buffer.from(JSON.stringify({ token: issuedToken, csrPem }));
      issuedToken = null;
      const result = await upstream(
        "/api/agent/register",
        "POST",
        { "Content-Type": "application/json" },
        body,
        "agents.example.test",
      );
      verify(result.status === 201, "synthetic agent registration");
      const value = JSON.parse(result.body.toString());
      verify(typeof value.agentId === "string", "agent identity response");
      return value.agentId;
    },
    verify() {
      if (fault) throw fault;
    },
    async close() {
      issuedToken = null;
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => tls.close(resolve));
      await rm(dir, { recursive: true, force: true });
    },
  };
}
function methodFor(path) {
  return path === "/api/admin/registry/defaults"
    ? "PUT"
    : [
          "/api/admin/registry/links",
          "/api/admin/registry/links/revoke",
          "/api/admin/registry/agents/disable",
        ].includes(path)
      ? "POST"
      : "GET";
}
for (const viewport of viewports)
  for (const mode of ["valid", "missing-origin", "wrong-origin", "wrong", "expired"]) {
    test(`registry browser ${viewport.width} ${mode}`, async () => {
      const deniedPath =
        mode === "valid"
          ? null
          : mode.endsWith("origin")
            ? "/api/admin/registry/links"
            : "/api/admin/registry";
      let gateway = null;
      let proxy;
      let browser;
      try {
        proxy = await bridge(() => gateway, mode);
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
        await withAdministration(
          async (activeGateway) => {
            gateway = activeGateway;
            const context = await browser.newContext({
              viewport,
              serviceWorkers: "block",
              reducedMotion: "reduce",
            });
            try {
              const requests = [];
              const violations = [];
              const denials = [];
              let expectedConsoleDenials = 0;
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
                const url = new URL(request.url());
                if (url.origin !== origin || !paths.has(url.pathname) || request.redirectedFrom())
                  violations.push("cross-origin or unknown browser request");
                requests.push(url.pathname);
              });
              const page = await context.newPage();
              page.setDefaultTimeout(5000);
              page.on("console", (message) => {
                if (message.type() !== "error" && message.type() !== "warning") return;
                if (
                  deniedPath &&
                  message.type() === "error" &&
                  message.location().url === origin + deniedPath &&
                  /^Failed to load resource: the server responded with a status of 403 \(Forbidden\)$/.test(
                    message.text(),
                  )
                )
                  expectedConsoleDenials++;
                else violations.push("browser console error or warning");
              });
              page.on("pageerror", () => violations.push("browser page error"));
              page.on("response", (response) => {
                if (response.status() !== 403) return;
                if (
                  response.url() === origin + deniedPath &&
                  response.request().method() === methodFor(deniedPath)
                )
                  denials.push(response.request());
                else violations.push("unexpected browser denial");
              });
              await page.goto(origin, { waitUntil: "networkidle", timeout: 5000 });
              await page.getByRole("heading", { name: "Agent registry" }).waitFor();
              if (mode === "valid" || mode.endsWith("origin"))
                verify(
                  await page.getByText(process.env.SMOKE_REVISION).isVisible(),
                  "baked revision rendered",
                );
              if (mode === "valid" || mode.endsWith("origin")) {
                if (mode === "valid") {
                  await page
                    .getByRole("spinbutton", { name: "Link lifetime in minutes (1–60)" })
                    .fill("20");
                  await page.getByRole("button", { name: "Save lifetime" }).focus();
                  await page.keyboard.press("Enter");
                  await page.getByText("Current lifetime: 20 minutes").waitFor();
                }
                await page.getByRole("button", { name: "Issue link" }).focus();
                await page.keyboard.press("Enter");
                if (mode === "valid") {
                  const issued = page.getByRole("textbox", { name: "Enrollment link" });
                  await issued.waitFor();
                  await issued.scrollIntoViewIfNeeded();
                  verify(
                    await issued.evaluate((element) => {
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
                    "issued link visible without horizontal overflow",
                  );
                  await page.getByRole("button", { name: "Issue link" }).focus();
                  await page.keyboard.press("Tab");
                  verify(
                    await issued.evaluate(
                      (element) =>
                        document.activeElement === element && element.matches(":focus-visible"),
                    ),
                    "issued link receives visible keyboard focus",
                  );
                  const agentId = await proxy.enroll();
                  await page.getByRole("button", { name: "Refresh registry" }).focus();
                  await page.keyboard.press("Enter");
                  await page.getByText("No active links.").waitFor();
                  await page.getByText(agentId).waitFor();
                  await page.getByText("Offline").waitFor();
                  verify(
                    (await page.getByRole("textbox", { name: "Enrollment link" }).count()) === 0,
                    "secret cleared after action",
                  );
                  await page.getByRole("button", { name: `Disable agent ${agentId}` }).click();
                  await page.getByText("Offline · Disabled").waitFor();
                  await page.getByRole("button", { name: `Re-enable agent ${agentId}` }).click();
                  await page.getByText("Offline", { exact: true }).waitFor();
                  await page.getByRole("button", { name: "Issue link" }).click();
                  await page.getByRole("textbox", { name: "Enrollment link" }).waitFor();
                  await page.reload({ waitUntil: "networkidle", timeout: 5000 });
                  await page.getByRole("heading", { name: "Agent registry" }).waitFor();
                  verify(
                    (await page.getByRole("textbox", { name: "Enrollment link" }).count()) === 0,
                    "secret cleared on reload",
                  );
                  await page.getByRole("button", { name: /^Revoke link / }).click();
                  await page.getByText("No active links.").waitFor();
                } else
                  await page.getByText("Registry unavailable. Refresh to try again.").waitFor();
              } else await page.getByText("Registry unavailable. Refresh to try again.").waitFor();
              verify(
                await page.evaluate(
                  () =>
                    localStorage.length === 0 &&
                    sessionStorage.length === 0 &&
                    document.documentElement.scrollWidth <= innerWidth,
                ),
                "storage and responsive layout",
              );
              verify(requests.includes("/api/admin/registry"), "registry request observed");
              verify(
                expectedConsoleDenials === (deniedPath ? 1 : 0) &&
                  denials.length === (deniedPath ? 1 : 0),
                "exact Chromium denial event",
              );
              verify(violations.length === 0, "same-origin browser requests");
              if (mode === "valid")
                verify(
                  [
                    "/api/admin/registry/defaults",
                    "/api/admin/registry/links",
                    "/api/admin/registry/agents/disable",
                    "/api/admin/registry/links/revoke",
                  ].every((path) =>
                    proxy.seen.some((item) => item.path === path && item.status === 200),
                  ),
                  "committed browser registry operations",
                );
              else if (mode.endsWith("origin"))
                verify(
                  proxy.seen.some(
                    (item) => item.path === "/api/admin/registry/links" && item.status === 403,
                  ),
                  "Origin denial",
                );
              else
                verify(
                  proxy.seen.some(
                    (item) => item.path === "/api/admin/registry" && item.status === 403,
                  ),
                  "Access denial",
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
            configuration: { GATEWAY_AGENT_ORIGIN: "https://agents.example.test" },
          },
        );
      } catch (error) {
        const detail = error instanceof Error ? error.message : "Unknown failure";
        throw new Error(detail.replace(/[A-Za-z0-9_-]{43}/g, "[redacted]"));
      } finally {
        await browser?.close();
        await proxy?.close();
      }
    });
  }
