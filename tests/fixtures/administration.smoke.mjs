import { beforeAll, test } from "vite-plus/test";
import { createServer } from "node:http";
import { access, mkdir, stat } from "node:fs/promises";
import { constants } from "node:fs";
import { createRequire } from "node:module";
import { createConnection } from "node:net";
import { basename, isAbsolute, join } from "node:path";

// Run explicitly with pnpm exec vp test run --config tests/fixtures/browser-smoke.config.ts
// --reporter=json --outputFile=<report path>.
// Gateway runs require an externally isolated network namespace with loopback only.
// Native request events observe violations; they do not prevent network egress.
const options = {
  target: process.env.SMOKE_TARGET,
  playwright: process.env.SMOKE_PLAYWRIGHT,
  chromium: process.env.SMOKE_CHROMIUM,
  png: process.env.SMOKE_PNG,
  revision: process.env.SMOKE_REVISION,
  entry: process.env.SMOKE_ENTRY,
};
const gatewayTarget = ["source", "package"].includes(options.target);
let withAdministration;
let successfulResource;
options.origin = options.target === "dev" ? "http://127.0.0.1:5173" : "http://127.0.0.1:4173";
class SmokeError extends Error {}
function diagnostic(error, label) {
  return error instanceof SmokeError ? error : new SmokeError(label);
}
let chromium;
beforeAll(async () => {
  if (gatewayTarget) {
    ({ withAdministration, successfulResource } = await import("./administrative-scenarios.mjs"));
  }
  check(
    ["source", "package", "dev", "preview"].includes(options.target),
    "Prerequisite: SMOKE_TARGET",
  );
  check(!process.env.STORAGE_BUNDLES, "Prerequisite: source fixture requires no bundle override");
  check(
    !gatewayTarget || /^[a-f0-9]{40}$/.test(options.revision ?? ""),
    "Prerequisite: SMOKE_REVISION",
  );
  check(gatewayTarget || options.revision === undefined, "Prerequisite: revision only for gateway");
  check(
    options.target === "package" || options.entry === undefined,
    "Prerequisite: entry only for package",
  );
  for (const [label, path, mode] of [
    ["Playwright", options.playwright, constants.R_OK],
    ["Chromium", options.chromium, constants.X_OK],
    ...(options.target === "package" ? [["package entry", options.entry, constants.R_OK]] : []),
  ]) {
    check(typeof path === "string" && isAbsolute(path), `Prerequisite: absolute ${label} path`);
    try {
      await access(path, mode);
      check((await stat(path)).isFile(), `Prerequisite: ${label} file`);
    } catch (error) {
      throw diagnostic(error, `Prerequisite: accessible ${label} file`);
    }
  }
  check(basename(options.playwright) === "index.mjs", "Prerequisite: Playwright index.mjs");
  if (options.png !== undefined) {
    check(isAbsolute(options.png), "Prerequisite: absolute screenshot directory");
    try {
      await mkdir(options.png, { recursive: true });
      check((await stat(options.png)).isDirectory(), "Prerequisite: screenshot directory");
      await access(options.png, constants.W_OK);
    } catch (error) {
      throw diagnostic(error, "Prerequisite: writable screenshot directory");
    }
  }
  try {
    // Native Node loading bypasses Vitest's external-path module transformation.
    ({ chromium } = createRequire(import.meta.url)(options.playwright));
  } catch {
    throw new SmokeError("Playwright import failed");
  }
  check(typeof chromium?.launch === "function", "Prerequisite: Chromium launch API");
  if (!gatewayTarget) {
    await new Promise((done, reject) => {
      const socket = createConnection({
        host: "127.0.0.1",
        port: options.target === "dev" ? 5173 : 4173,
      });
      socket.setTimeout(1500);
      socket.once("connect", () => {
        socket.destroy();
        done();
      });
      const fail = () => {
        socket.destroy();
        reject(new SmokeError("Prerequisite: standalone server listening"));
      };
      socket.once("error", fail);
      socket.once("timeout", fail);
    });
  }
});
const routes = [
  "/",
  "/assets/admin.css",
  "/assets/admin.js",
  "/assets/gate.svg",
  "/api/admin/status",
];
const statusPath = routes[4];
const scriptPath = routes[2];
const sizes = [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
];
function check(value, label) {
  if (!value) throw new SmokeError(label);
}
const credentials = (headers) =>
  Object.keys(headers).some((name) =>
    /authorization|cookie|cf-access|api-key|token|secret/i.test(name),
  );

async function proxy(gateway, deniedScript = false) {
  let assertion = gateway.key.assertion({ exp: Math.floor(Date.now() / 1000) + 30 });
  let failure;
  let deny = false;
  let splitStatuses = 0;
  const seen = [];
  let origin;
  let host;
  const rejection = {
    "cache-control": "no-store",
    "content-length": "0",
    connection: "close",
  };
  const rejectSocket = (socket) => {
    failure ??= new SmokeError("Proxy rejected transport");
    socket.on("error", () => {});
    socket.end(
      "HTTP/1.1 400 Bad Request\r\nCache-Control: no-store\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
      () => socket.destroy(),
    );
  };
  const server = createServer(async (request, response) => {
    try {
      // Accept only exact origin-form paths and the bound loopback Host.
      const target = routes.find((path) => request.url === path);
      const hosts = request.rawHeaders.filter(
        (_, index) => index % 2 === 0 && request.rawHeaders[index].toLowerCase() === "host",
      );
      check(
        request.method === "GET" &&
          target !== undefined &&
          hosts.length === 1 &&
          request.headers.host === host &&
          request.headers["transfer-encoding"] === undefined &&
          (request.headers["content-length"] === undefined ||
            request.headers["content-length"] === "0") &&
          request.headers.expect === undefined &&
          request.headers.upgrade === undefined,
        "Proxy request boundary",
      );
      check(!credentials(request.headers), "Proxy credentials");
      const scriptDenied = deniedScript && request.method === "GET" && target === scriptPath;
      check(!deniedScript || target !== statusPath, "Denied script makes zero proxy API requests");
      const result = await gateway.request(scriptDenied ? null : assertion, { target }).done;
      if (scriptDenied || (deny && target === statusPath)) {
        check(
          result.status === 403 &&
            result.body === "" &&
            result.headers["cache-control"] === "no-store" &&
            !result.headers.location &&
            !result.headers["www-authenticate"],
          "Upstream denial",
        );
      } else {
        try {
          successfulResource(result, gateway, target);
        } catch {
          throw new SmokeError("Upstream resource validation");
        }
      }
      const body = Buffer.from(result.body);
      check(
        result.headers["content-length"] === String(body.length),
        "Upstream exact content length",
      );
      const headers = {
        "cache-control": "no-store",
        "content-length": String(body.length),
        connection: "close",
        "content-security-policy":
          "default-src 'self'; connect-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; frame-src 'none'; worker-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      };
      // successfulResource verified the exact MIME; denials carry no content type.
      if (result.status === 200) headers["content-type"] = result.headers["content-type"];
      seen.push({ target, status: result.status });
      response.writeHead(result.status, headers);
      if (
        target === statusPath &&
        result.status === 200 &&
        seen.filter((item) => item.target === statusPath && item.status === 200).length === 2
      ) {
        check(body.length > 1, "Status body spans both chunks");
        response.write(body.subarray(0, 1));
        // Delay only transport of the original bytes, preserving headers and length.
        await new Promise((done) => setTimeout(done, 35));
        response.write(body.subarray(1));
        splitStatuses++;
        response.end();
      } else response.end(body);
    } catch (error) {
      failure ??= diagnostic(error, "Proxy upstream operation");
      if (!response.headersSent) {
        response.writeHead(400, rejection);
        response.end();
      } else response.destroy();
    }
  });
  server.requestTimeout = 5000;
  server.headersTimeout = 5000;
  server.on("clientError", (_error, socket) => rejectSocket(socket));
  server.on("connect", (_request, socket) => rejectSocket(socket));
  server.on("upgrade", (_request, socket) => rejectSocket(socket));
  for (const event of ["checkContinue", "checkExpectation"])
    server.on(event, (_request, response) => {
      failure ??= new SmokeError("Proxy rejected expectation");
      response.writeHead(400, rejection);
      response.end();
    });
  await new Promise((done, reject) => {
    server.once("error", () => reject(new SmokeError("Proxy listen")));
    server.listen(0, "127.0.0.1", done);
  });
  host = `127.0.0.1:${server.address().port}`;
  origin = `http://${host}`;
  return {
    origin,
    seen,
    verify() {
      if (failure) throw failure;
    },
    verifySplitStatuses() {
      check(splitStatuses === 1, "Exactly one split successful status");
    },
    async revoke(kind) {
      if (kind === "missing") assertion = null;
      else await gateway.control.advance({ wall: 31000 });
      deny = true;
    },
    async close() {
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
    },
  };
}

async function guardedPage(browser, viewport, origin, dev = false, deniedScript = false) {
  const context = await browser.newContext({
    viewport,
    serviceWorkers: "block",
    reducedMotion: "reduce",
  });
  const errors = [];
  const requests = [];
  const denials = [];
  const consoles = [];
  const failures = [];
  const requestRecords = new Map();
  const pendingRequests = new Set();
  const hmrUrl = /^ws:\/\/127\.0\.0\.1:5173\/\?token=[A-Za-z0-9_-]+$/;
  let hmrSockets = 0;
  let allowDenial = deniedScript;
  let hmrConnected = false;
  let hmrClientConnected = false;
  const assets = new Set(["/", ...(dev ? ["/@vite/client"] : [])]);
  const standaloneAsset = (path, importer) =>
    /^\/assets\/[A-Za-z0-9._-]+\.(?:js|css|svg)$/.test(path) ||
    (dev &&
      (path === "/src/main.tsx" ||
        path === "/@react-refresh" ||
        /^\/node_modules\/\.vite\/deps\/[A-Za-z0-9._-]+\.js$/.test(path) ||
        /^\/@fs\/[^?#]+\/packages\/admin-ui\/src\/[A-Za-z0-9._-]+\.(?:tsx?|css|svg)$/.test(path) ||
        (importer === "/@vite/client" &&
          /^\/@fs\/.+\/node_modules\/\.pnpm\/@voidzero-dev\+vite-plus-core@[^/]+\/node_modules\/@voidzero-dev\/vite-plus-core\/dist\/vite\/client\/env\.mjs$/.test(
            path,
          ))));
  const permittedQuery = (url) =>
    url.pathname === "/"
      ? !url.search ||
        url.search === "?gateway=true&admin=true&administration=true&storageMode=configured"
      : !url.search ||
        (dev && /^\?(?:(?:v=[a-f0-9]+|t=\d+|import|direct)(?:&|$))+$/i.test(url.search));
  const discover = (source, base) => {
    for (const match of source.matchAll(
      /(?:\b(?:from|import)\s*(?:\(\s*)?["']|\b(?:src|href)=["'])([^"']+)["']/g,
    )) {
      const dependency = new URL(match[1], base);
      if (
        dependency.origin === origin &&
        !dependency.username &&
        !dependency.password &&
        permittedQuery(dependency) &&
        standaloneAsset(dependency.pathname, new URL(base).pathname) &&
        !dependency.hash
      )
        assets.add(dependency.pathname);
    }
  };
  const fail = (error) => errors.push(diagnostic(error, "Browser event error"));
  await context.exposeBinding("smokeForbidden", () =>
    fail(new SmokeError("Forbidden browser operation")),
  );
  await context.addInitScript(
    ({ dev, hmrPattern }) => {
      const forbidden = () => {
        void window.smokeForbidden();
        throw new Error("Forbidden browser operation");
      };
      for (const name of ["Worker", "SharedWorker"]) window[name] = forbidden;
      const NativeWebSocket = window.WebSocket;
      let sockets = 0;
      window.WebSocket = new Proxy(NativeWebSocket, {
        construct(target, args) {
          const [url, protocols] = args;
          if (
            !dev ||
            sockets !== 0 ||
            typeof url !== "string" ||
            !new RegExp(hmrPattern).test(url) ||
            !(
              protocols === "vite-hmr" ||
              (Array.isArray(protocols) && protocols.length === 1 && protocols[0] === "vite-hmr")
            )
          )
            return forbidden();
          sockets++;
          return Reflect.construct(target, args);
        },
      });
      Object.defineProperty(document, "cookie", { get: forbidden, set: forbidden });
      for (const name of ["get", "create", "store", "preventSilentAccess"])
        if (navigator.credentials) navigator.credentials[name] = forbidden;
    },
    { dev, hmrPattern: hmrUrl.source },
  );
  if (gatewayTarget) {
    // Observe the native stack without routing, CDP or browser proxy settings.
    context.on("request", (request) => {
      requestRecords.set(request, {
        index: requestRecords.size,
        routeIndex: routes.findIndex((path) => request.url() === origin + path),
        status: null,
        finished: false,
        afterDenial: allowDenial,
      });
      const observation = (async () => {
        const url = new URL(request.url());
        check(
          url.origin === origin &&
            !url.username &&
            !url.password &&
            routes.some((path) => request.url() === origin + path) &&
            request.method() === "GET" &&
            !request.redirectedFrom() &&
            !request.redirectedTo() &&
            request.postData() === null,
          "Allowed native gateway request",
        );
        check(
          !deniedScript || url.pathname !== statusPath,
          "Denied script makes zero browser API requests",
        );
        requests.push(url.pathname);
        check(!credentials(await request.allHeaders()), "Allowed native gateway headers");
      })().catch((error) => fail(diagnostic(error, "Native gateway request observation")));
      pendingRequests.add(observation);
      void observation.then(() => pendingRequests.delete(observation));
    });
    context.on("requestfinished", (request) => {
      try {
        const record = requestRecords.get(request);
        check(record && !record.finished, "Observed unique native request completion");
        record.finished = true;
      } catch (error) {
        fail(error);
      }
    });
  } else {
    await context.route("**/*", async (route) => {
      try {
        const request = route.request();
        const url = new URL(request.url());
        const path = url.pathname;
        const asset = assets.has(path) && permittedQuery(url);
        check(
          url.origin === origin &&
            !url.username &&
            !url.password &&
            asset &&
            request.method() === "GET" &&
            !request.redirectedFrom() &&
            request.postData() === null &&
            !credentials(await request.allHeaders()),
          "Allowed browser request",
        );
        requests.push(path);
        const response = await route.fetch({ maxRedirects: 0, timeout: 1500 });
        check(response.status() === 200, "Browser response status without redirect");
        const headers = response.headers();
        check(
          !headers["set-cookie"] && !headers["www-authenticate"] && !headers.location,
          "Response credentials and redirects",
        );
        if (path === "/" || (dev && /(?:\.(?:[cm]?js|tsx?|css)|\/@vite\/client)$/.test(path)))
          discover(await response.text(), url.href);
        // Keep response/redirect preflight and exact dependency discovery before
        // dev traffic uses the browser network stack, including the client.
        if (dev) await route.continue();
        else await route.fulfill({ response });
      } catch (error) {
        fail(diagnostic(error, "Browser request operation"));
        await route.abort().catch(fail);
      }
    });
  }
  const page = await context.newPage();
  if (gatewayTarget) {
    await page.addInitScript(() => {
      window.smokeLoading = { count: 0, stale: false };
      let loading = false;
      new MutationObserver(() => {
        const busy = document.querySelector("#admin-status")?.getAttribute("aria-busy") === "true";
        if (busy) {
          if (!loading) window.smokeLoading.count++;
          if (
            document.querySelector("#admin-revision")?.textContent !== "" ||
            document.querySelector("#admin-storage-mode")?.textContent !== "" ||
            document.querySelector("#admin-message")?.textContent !== "Checking status…"
          )
            window.smokeLoading.stale = true;
        }
        loading = busy;
      }).observe(document, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true,
      });
    });
    page.on("framenavigated", (frame) => {
      try {
        const url = new URL(frame.url());
        check(
          frame === page.mainFrame() &&
            url.origin === origin &&
            !url.username &&
            !url.password &&
            url.pathname === "/" &&
            !url.search,
          "Gateway browser origin navigation guard",
        );
      } catch (error) {
        fail(diagnostic(error, "Gateway browser navigation"));
      }
    });
  }
  page.setDefaultTimeout(1500);
  page.setDefaultNavigationTimeout(2500);
  page.on("worker", () => fail(new SmokeError("Forbidden browser worker")));
  page.on("websocket", (socket) => {
    socket.on("socketerror", () => fail(new SmokeError("Browser WebSocket error")));
    try {
      check(dev && hmrUrl.test(socket.url()) && ++hmrSockets === 1, "Exact HMR socket");
      socket.on("framereceived", ({ payload }) => {
        try {
          const message = JSON.parse(String(payload));
          if (message.type === "connected") {
            check(Object.keys(message).length === 1 && !hmrConnected, "Exact HMR connected frame");
            hmrConnected = true;
          }
        } catch (error) {
          fail(diagnostic(error, "HMR incoming frame"));
        }
      });
    } catch (error) {
      fail(error);
    }
  });
  page.on("dialog", (dialog) => {
    fail(new SmokeError("Forbidden browser dialog"));
    void dialog.dismiss().catch(fail);
  });
  page.on("pageerror", () => fail(new SmokeError("Browser page error")));
  // Keep diagnostics finite and credential-free; correlate by Request identity.
  (gatewayTarget ? context : page).on("requestfailed", (request) => {
    if (gatewayTarget) {
      failures.push({
        request,
        aborted: request.failure()?.errorText === "net::ERR_ABORTED",
        afterDenial: allowDenial,
      });
    } else failures.push(routes.findIndex((path) => request.url() === origin + path));
  });
  const consoleDetails = () => JSON.stringify(consoles.map((item) => item.type));
  const failureDetails = () =>
    JSON.stringify(
      gatewayTarget
        ? failures.map(({ request, aborted }) => ({
            index: requestRecords.get(request)?.index ?? -1,
            routeIndex: requestRecords.get(request)?.routeIndex ?? -1,
            status: requestRecords.get(request)?.status ?? null,
            aborted,
          }))
        : failures,
    );
  const healthy = () => {
    const optionalDenialAbort =
      gatewayTarget &&
      failures.length === 1 &&
      failures[0].aborted &&
      failures[0].afterDenial &&
      requestRecords.get(failures[0].request)?.afterDenial &&
      requestRecords.get(failures[0].request)?.status === 403 &&
      denials.length === 1 &&
      denials[0] === failures[0].request;
    if (errors.length || (failures.length && !optionalDenialAbort))
      throw new SmokeError(
        `${errors[0]?.message ?? "Browser request failure"}; console types: ${consoleDetails()}; failed requests: ${failureDetails()}`,
      );
  };
  context.on("page", (other) => {
    if (other !== page) fail(new SmokeError("Forbidden browser popup"));
  });
  page.on("console", (message) => {
    if (dev && message.type() === "debug" && message.text() === "[vite] connected.")
      hmrClientConnected = true;
    if (message.type() !== "error" && message.type() !== "warning") return;
    consoles.push({
      type: message.type(),
      expected:
        allowDenial &&
        message.type() === "error" &&
        message.location().url === origin + (deniedScript ? scriptPath : statusPath) &&
        /^Failed to load resource: the server responded with a status of 403 \(Forbidden\)$/.test(
          message.text(),
        ),
    });
  });
  (gatewayTarget ? context : page).on("response", (response) => {
    try {
      if (gatewayTarget) {
        const record = requestRecords.get(response.request());
        check(record, "Observed native response request");
        check(record.status === null, "Unique native response request");
        record.status = response.status();
        check(
          !response.request().redirectedFrom() && !response.request().redirectedTo(),
          "Native response without redirects",
        );
      }
      const headers = response.headers();
      check(
        !headers["set-cookie"] && !headers["www-authenticate"] && !headers.location,
        "Response credentials",
      );
      if (response.status() === 403) {
        check(
          allowDenial &&
            (!gatewayTarget || requestRecords.get(response.request())?.afterDenial) &&
            response.url() === origin + (deniedScript ? scriptPath : statusPath) &&
            response.request().method() === "GET" &&
            headers["cache-control"] === "no-store" &&
            headers["content-length"] === "0",
          "Exact browser status denial",
        );
        // The proxy verifies the empty body and its exact zero-length framing.
        denials.push(response.request());
      } else check(response.status() === 200, "Browser response");
    } catch (error) {
      fail(error);
    }
  });
  return {
    page,
    context,
    requests,
    assets,
    healthy,
    deny: () => {
      allowDenial = true;
    },
    async verify(denied = false) {
      if (dev) {
        const deadline = performance.now() + 1500;
        while ((!hmrConnected || !hmrClientConnected) && performance.now() < deadline) {
          healthy();
          check(consoles.length === 0, `HMR console errors: ${consoleDetails()}`);
          await new Promise((done) => setTimeout(done, 20));
        }
        check(hmrSockets === 1 && hmrConnected && hmrClientConnected, "Live HMR connection");
      }
      check((await context.cookies()).length === 0, "Credential-free context");
      // Allow queued console and network events to arrive before checking them.
      await new Promise((done) => setTimeout(done, 100));
      if (gatewayTarget) await Promise.all(pendingRequests);
      healthy();
      if (gatewayTarget) {
        check(
          [...requestRecords.values()].every((record) => record.status !== null),
          "Every native request has a response",
        );
        const statuses = [...requestRecords].filter(
          ([, record]) => routes[record.routeIndex] === statusPath,
        );
        if (deniedScript) {
          check(statuses.length === 0, "Zero native API requests after script denial");
          const scripts = [...requestRecords].filter(
            ([, record]) => routes[record.routeIndex] === scriptPath,
          );
          check(
            scripts.length === 1 && scripts[0][0] === denials[0] && scripts[0][1].status === 403,
            "Exact native denied script request identity",
          );
          check(
            [...requestRecords.values()]
              .filter((record) => routes[record.routeIndex] !== scriptPath)
              .every((record) => record.status === 200 && record.finished),
            "Every other native resource finishes successfully",
          );
          check(
            routes.slice(0, 4).every((path) => requests.includes(path)),
            "All four page resources requested",
          );
        } else {
          check(statuses.length === (denied ? 3 : 2), "Exact native status request count");
          check(
            statuses
              .slice(0, 2)
              .every(
                ([, record]) => record.status === 200 && record.finished && !record.afterDenial,
              ),
            "Initial and keyboard refresh requests finished successfully",
          );
          check(
            !denied ||
              (statuses[2][0] === denials[0] &&
                statuses[2][1].status === 403 &&
                statuses[2][1].afterDenial),
            "Exact native denied status request identity",
          );
        }
      }
      check(denials.length === (denied || deniedScript ? 1 : 0), "Exact failed refresh");
      check(
        consoles.every((item) => item.expected),
        `Unexpected browser console error or warning: ${consoleDetails()}`,
      );
      check(
        !(denied || deniedScript) || consoles.length !== 0,
        "Missing Chromium 403 console error (count 0)",
      );
      check(
        consoles.length === (denied || deniedScript ? 1 : 0),
        "Exact Chromium 403 console count",
      );
    },
  };
}

async function design(page, viewport) {
  check(
    await page.evaluate((width) => {
      const style = (selector) => getComputedStyle(document.querySelector(selector));
      const rect = (selector) => document.querySelector(selector).getBoundingClientRect();
      return (
        document.querySelector("h1").textContent === "Gateway Admin" &&
        style(":root").backgroundColor === "rgb(244, 241, 233)" &&
        style(".arch-front").borderTopColor === "rgb(37, 59, 198)" &&
        rect(".art").height >= 240 &&
        rect(".arch-front").width > 0 &&
        document.documentElement.scrollWidth <= width &&
        document.body.scrollWidth <= width &&
        [...document.querySelectorAll("header, main, footer, .copy, .art")].every((element) => {
          const box = element.getBoundingClientRect();
          return box.width > 0 && box.left >= 0 && box.right <= width;
        }) &&
        (width < 640
          ? rect(".art").top >= rect(".copy").bottom
          : rect(".art").left >= rect(".copy").right)
      );
    }, viewport.width),
    "Preserved responsive design",
  );
  await page.keyboard.press("Tab");
  check(
    await page.evaluate(
      () =>
        document.activeElement.matches(".skip") &&
        document.activeElement.getBoundingClientRect().top >= 0 &&
        getComputedStyle(document.activeElement).outlineWidth === "3px",
    ),
    "Visible skip focus",
  );
  await page.keyboard.press("Enter");
  check(await page.evaluate(() => location.hash === "#main"), "Skip destination");
}

async function keyboardTarget(page, selector) {
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press("Tab");
    if (await page.evaluate((value) => document.activeElement.matches(value), selector)) {
      check(
        await page.evaluate(() => getComputedStyle(document.activeElement).outlineWidth === "3px"),
        "Visible control focus",
      );
      return;
    }
  }
  throw new SmokeError("Keyboard control reachable");
}

async function loadingState(page, count) {
  check(
    await page.evaluate(
      (expected) => window.smokeLoading.count === expected && !window.smokeLoading.stale,
      count,
    ),
    "Every status request clears both values while loading",
  );
}

async function values(page, gateway) {
  await page.waitForFunction(
    ({ revision, configured }) =>
      document.querySelector("#admin-revision").textContent === revision &&
      document.querySelector("#admin-storage-mode").textContent ===
        (configured ? "configured" : "diskless") &&
      document.querySelector("#admin-message").textContent === "Status updated.",
    { revision: gateway.revision, configured: gateway.configured },
  );
  check((await page.locator("#admin-status dd").count()) === 2, "Exactly two rendered fields");
  check(await page.locator("#admin-revision").isVisible(), "Visible revision field");
  check(await page.locator("#admin-storage-mode").isVisible(), "Visible storage mode field");
  check(
    await page
      .locator("#admin-revision")
      .evaluate((element) =>
        element.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
      ),
    "Native visible revision field",
  );
  check(
    await page
      .locator("#admin-storage-mode")
      .evaluate((element) =>
        element.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
      ),
    "Native visible storage mode field",
  );
}

async function capture(page, name) {
  if (!options.png) return;
  await mkdir(options.png, { recursive: true });
  await page.screenshot({ path: join(options.png, `${name}.png`), fullPage: true, timeout: 1500 });
}

async function runGateway(browser, viewport, configured, kind) {
  const deniedScript = kind === "script";
  await withAdministration(
    async (gateway) => {
      let bridge;
      let view;
      let stage = "Gateway proxy setup";
      try {
        bridge = await proxy(gateway, deniedScript);
        view = await guardedPage(browser, viewport, bridge.origin, false, deniedScript);
        const { page } = view;
        stage = "Gateway navigation";
        const navigation = await page.goto(bridge.origin);
        check(navigation.status() === 200, "Real gateway HTML succeeds");
        if (deniedScript) {
          await page.waitForLoadState("networkidle");
          await design(page, viewport);
          await loadingState(page, 0);
          check(
            await page.evaluate(() => {
              const message = document.querySelector("#admin-message");
              const refresh = document.querySelector("#admin-refresh");
              return (
                message.textContent ===
                  "Status unavailable. Reload the page after access is restored." &&
                message.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
                document.querySelector("#admin-status").getAttribute("aria-busy") !== "true" &&
                document.querySelector("#admin-revision").textContent === "" &&
                document.querySelector("#admin-storage-mode").textContent === "" &&
                refresh.hidden &&
                !refresh.checkVisibility({ opacityProperty: true, visibilityProperty: true })
              );
            }),
            "Denied script leaves visible neutral reload guidance, empty fields and hidden Refresh",
          );
          await capture(page, `gateway-${viewport.width}-${configured}-${kind}-denied`);
          for (let i = 0; i < 8; i++) {
            await page.keyboard.press("Tab");
            check(
              await page.evaluate(() => document.activeElement.id !== "admin-refresh"),
              "Denied script Refresh is not keyboard active",
            );
          }
          await view.verify();
          bridge.verify();
          check(
            bridge.seen.filter((item) => item.target === statusPath).length === 0,
            "Zero proxy API responses after script denial",
          );
          check(
            bridge.seen.filter((item) => item.target === scriptPath && item.status === 403)
              .length === 1,
            "Exactly one upstream script denial",
          );
          return;
        }
        await values(page, gateway);
        await loadingState(page, 1);
        // Finish the initial favicon request before the skip link changes the hash.
        await page.waitForLoadState("networkidle");
        await design(page, viewport);
        await keyboardTarget(page, "#admin-refresh");
        check(
          (await page.locator("#admin-refresh").isEnabled()) &&
            (await page
              .locator("#admin-refresh")
              .evaluate(
                (element) =>
                  !element.hidden &&
                  element.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
              )),
          "Executed Refresh is natively visible and enabled",
        );
        check(
          routes.every(
            (target) =>
              view.requests.includes(target) && bridge.seen.some((item) => item.target === target),
          ),
          "All five resources before first Refresh",
        );
        check(
          bridge.seen.filter((item) => item.target === statusPath).length === 1 &&
            view.requests.filter((path) => path === statusPath).length === 1,
          "One initial status fetch",
        );
        stage = "Gateway refresh";
        await page.keyboard.press("Enter");
        await values(page, gateway);
        await loadingState(page, 2);
        check(
          await page.evaluate(() => document.activeElement.id === "admin-refresh"),
          "Refresh retains focus",
        );
        check(
          bridge.seen.filter((item) => item.target === statusPath).length === 2,
          "Initial and keyboard requests",
        );
        await capture(page, `gateway-${viewport.width}-${configured}-${kind}-success`);
        await view.verify();
        await bridge.revoke(kind);
        view.deny();
        stage = "Gateway denied refresh";
        await page.keyboard.press("Enter");
        await page.waitForFunction(
          () =>
            document.querySelector("#admin-message").textContent ===
              "Status unavailable. Refresh to try again." &&
            document.querySelector("#admin-revision").textContent === "" &&
            document.querySelector("#admin-storage-mode").textContent === "",
        );
        check(
          bridge.seen.filter((item) => item.target === statusPath).length === 3,
          "One failed refresh",
        );
        await loadingState(page, 3);
        await capture(page, `gateway-${viewport.width}-${configured}-${kind}-denied`);
        await view.verify(true);
        bridge.verify();
        bridge.verifySplitStatuses();
      } catch (error) {
        view?.healthy();
        bridge?.verify();
        throw diagnostic(error, stage);
      } finally {
        try {
          await view?.context.close().catch((error) => {
            throw diagnostic(error, "Gateway context cleanup");
          });
        } finally {
          await bridge?.close().catch((error) => {
            throw diagnostic(error, "Gateway proxy cleanup");
          });
        }
      }
    },
    { configured, revision: options.revision, entry: options.entry },
  );
}

async function runStandalone(browser, viewport, inputs) {
  const view = await guardedPage(browser, viewport, options.origin, options.target === "dev");
  try {
    const { page } = view;
    if (inputs)
      await page.addInitScript(() => {
        Object.assign(window, {
          gateway: true,
          admin: true,
          administration: true,
          GATEWAY_ADMIN_ENABLED: true,
          GATEWAY_REVISION: "a".repeat(40),
          __GATEWAY_REVISION__: "a".repeat(40),
          storageMode: "configured",
        });
        localStorage.setItem("gateway", "true");
        sessionStorage.setItem("administration", "true");
      });
    await page.goto(
      options.origin +
        (inputs ? "/?gateway=true&admin=true&administration=true&storageMode=configured" : "/"),
    );
    await design(page, viewport);
    await keyboardTarget(page, "summary");
    await page.keyboard.press("Enter");
    check(
      (await page.locator("details").getAttribute("open")) !== null,
      "Keyboard scope disclosure",
    );
    check(
      await page.evaluate(
        () =>
          !document.querySelector("#admin-status, #admin-refresh, #admin-revision, input, form") &&
          document.querySelector(".lead").textContent === "Administration is not implemented." &&
          !document.body.classList.contains("gateway") &&
          [...document.scripts].some(
            (script) =>
              (script.type === "module" && script.src.endsWith("/src/main.tsx")) ||
              (script.type === "module" && script.src.includes("/assets/")),
          ),
      ),
      "Standalone remains scaffold",
    );
    await capture(page, `${options.target}-${viewport.width}-${inputs}`);
    await view.verify();
    check(
      view.requests.every((path) => view.assets.has(path)),
      "Standalone traffic",
    );
  } catch (error) {
    view.healthy();
    throw error;
  } finally {
    await view.context.close();
  }
}

// Nonstandard suffix plus an explicit config keeps this out of pnpm test.
for (const viewport of sizes) {
  const scenarios = gatewayTarget
    ? [
        ...[false, true].flatMap((configured) =>
          ["missing", "expiry"].map((kind) => ({ configured, kind })),
        ),
        { configured: false, kind: "script" },
      ]
    : [{ inputs: false }, { inputs: true }];
  for (const scenario of scenarios) {
    test(`browser ${viewport.width} ${JSON.stringify(scenario)}`, async () => {
      let browser;
      try {
        try {
          browser = await chromium.launch({
            executablePath: options.chromium,
            headless: true,
            chromiumSandbox: true,
            timeout: 10000,
          });
        } catch {
          throw new SmokeError("Chromium launch failed");
        }
        if (gatewayTarget) await runGateway(browser, viewport, scenario.configured, scenario.kind);
        else await runStandalone(browser, viewport, scenario.inputs);
      } catch (error) {
        throw diagnostic(error, "Browser scenario operation failed");
      } finally {
        if (browser)
          await browser.close().catch(() => {
            throw new SmokeError("Browser cleanup failed");
          });
      }
    });
  }
}
