const { syncBuiltinESMExports } = require("node:module");
const http = require("node:http");
const https = require("node:https");
const net = require("node:net");
const tls = require("node:tls");
const dns = require("node:dns");
const childProcess = require("node:child_process");
const originalExecFile = childProcess.execFile;
const { performance } = require("node:perf_hooks");
const fixed = "https://fictional-team.cloudflareaccess.com/cdn-cgi/access/certs";
const port = Number(process.env.ADMIN_TEST_PORT);
const originalRequest = http.request;
const serverEmit = http.Server.prototype.emit;
const originalConnect = net.Socket.prototype.connect;
const originalLookup = dns.lookup;
const realDate = Date;
const realNow = performance.now.bind(performance);
const realHrtime = process.hrtime.bind(process);
const realBigint = process.hrtime.bigint.bind(process.hrtime);
let wall = 0;
let monotonic = 0;
let stallDns = false;
const report = (event) => process.send?.({ administrative: event });
// Observe completed synchronous request dispatch without changing its result.
http.Server.prototype.emit = function (event, ...args) {
  const result = serverEmit.call(this, event, ...args);
  if (event === "request") report("incoming");
  return result;
};
function deny() {
  report("egress");
  throw new Error("Test egress blocked");
}
function controlledLookup(_hostname, options, callback) {
  report("dns");
  if (typeof options === "function") {
    callback = options;
    options = {};
  }
  if (!stallDns)
    queueMicrotask(() =>
      options.all
        ? callback(null, [{ address: "127.0.0.1", family: 4 }])
        : callback(null, "127.0.0.1", 4),
    );
}
const permittedLookups = new WeakSet([controlledLookup]);
// Only the production helper's exact program and fixed target may spawn a
// child. Its empty production environment is replaced solely by test isolation.
const lookupScript = `
const { lookup } = require("node:dns");
lookup(process.argv[1], JSON.parse(process.argv[2]), (error, address, family) => {
  if (error) process.exitCode = 1;
  else process.stdout.write(JSON.stringify([address, family]));
});
`;
childProcess.execFile = function (file, args, options, callback) {
  if (
    file !== process.execPath ||
    !Array.isArray(args) ||
    args.length !== 6 ||
    args[0] !== "--input-type=commonjs" ||
    args[1] !== "-e" ||
    args[2] !== lookupScript ||
    args[3] !== "--" ||
    args[4] !== "fictional-team.cloudflareaccess.com" ||
    !options ||
    Object.keys(options).some(
      (key) => !["env", "signal", "killSignal", "maxBuffer"].includes(key),
    ) ||
    !(options.signal instanceof AbortSignal) ||
    options.killSignal !== "SIGKILL" ||
    options.maxBuffer !== 4096 ||
    !options.env ||
    Object.keys(options.env).length !== 0
  )
    return deny();
  let lookupOptions;
  try {
    lookupOptions = JSON.parse(args[5]);
  } catch {
    return deny();
  }
  if (
    !lookupOptions ||
    typeof lookupOptions !== "object" ||
    Array.isArray(lookupOptions) ||
    Object.keys(lookupOptions).some((key) => !["family", "hints", "all"].includes(key)) ||
    ![0, 4].includes(lookupOptions.family) ||
    lookupOptions.hints !== 0 ||
    (lookupOptions.all !== undefined && typeof lookupOptions.all !== "boolean")
  )
    return deny();
  report("helper");
  return originalExecFile(
    process.execPath,
    [
      "--input-type=commonjs",
      "-e",
      lookupScript,
      "--",
      "fictional-team.cloudflareaccess.com",
      JSON.stringify(lookupOptions),
    ],
    {
      signal: options.signal,
      killSignal: "SIGKILL",
      maxBuffer: 4096,
      env: {
        NODE_OPTIONS: `--require=${require("node:path").join(__dirname, "administrative-dns.cjs")}`,
        ADMIN_TEST_STALL_DNS: stallDns ? "1" : "0",
        ...(process.env.ADMIN_TEST_NATIVE_DNS
          ? {
              ADMIN_TEST_NATIVE_DNS: "1",
              LD_PRELOAD: process.env.ADMIN_TEST_INTERPOSER,
              ADMIN_TEST_RELEASE: process.env.ADMIN_TEST_RELEASE,
              ADMIN_TEST_RECORDS: process.env.ADMIN_TEST_RECORDS,
            }
          : {}),
      },
    },
    callback,
  );
};
net.Socket.prototype.connect = function (...args) {
  const normalized = Array.isArray(args[0]) ? args[0] : args;
  const options = { ...normalized[0] };
  if (
    !options ||
    typeof options !== "object" ||
    !permittedLookups.has(options.lookup) ||
    Number(options.port) !== port ||
    options.host !== "fictional-team.cloudflareaccess.com"
  )
    return deny();
  // Never hand caller-owned options to net after checking them.
  return originalConnect.call(
    this,
    {
      host: "fictional-team.cloudflareaccess.com",
      port,
      lookup: options.lookup,
    },
    typeof normalized[1] === "function" ? normalized[1] : undefined,
  );
};
tls.connect = deny;
for (const name of Object.keys(dns)) {
  if (
    name === "lookup" ||
    name === "lookupService" ||
    name === "reverse" ||
    name.startsWith("resolve")
  ) {
    if (typeof dns[name] === "function") dns[name] = deny;
    if (typeof dns.promises[name] === "function") dns.promises[name] = async () => deny();
  }
}
dns.lookup = function (hostname, ...args) {
  if (net.isIP(hostname)) return originalLookup.call(dns, hostname, ...args);
  return deny();
};
for (const Resolver of [dns.Resolver, dns.promises.Resolver]) {
  for (const name of Object.getOwnPropertyNames(Resolver.prototype))
    if (name.startsWith("resolve") || name === "reverse") Resolver.prototype[name] = deny;
}
function route(input, options, callback) {
  if (typeof options === "function") {
    callback = options;
    options = {};
  }
  const objectForm = typeof input === "object" && !(input instanceof URL);
  const supplied = objectForm ? { ...input, ...options } : { ...options };
  let parsed;
  try {
    parsed = objectForm
      ? new URL(
          `${supplied.protocol || "https:"}//${supplied.hostname || supplied.host}${supplied.port ? `:${supplied.port}` : ""}${supplied.path || "/"}`,
        )
      : new URL(input);
  } catch {
    return deny();
  }
  const headers = new Headers(supplied.headers);
  const override =
    !objectForm &&
    ["hostname", "host", "port", "path", "protocol"].some((field) => supplied[field] !== undefined);
  if (
    parsed.href !== fixed ||
    parsed.username ||
    parsed.password ||
    override ||
    (supplied.method || "GET") !== "GET" ||
    supplied.auth ||
    supplied.rejectUnauthorized === false ||
    (supplied.lookup !== undefined &&
      (typeof supplied.lookup !== "function" ||
        supplied.agent !== false ||
        supplied.rejectUnauthorized !== true ||
        supplied.method !== "GET" ||
        !(supplied.signal instanceof AbortSignal))) ||
    supplied.createConnection ||
    supplied.agent ||
    [...headers.keys()].some((name) =>
      ["authorization", "cookie", "cf-access-jwt-assertion"].includes(name),
    )
  )
    return deny();
  options = supplied;
  let localLookup = controlledLookup;
  if (supplied.lookup) {
    const suppliedLookup = supplied.lookup;
    localLookup = (hostname, lookupOptions, callbackLookup) => {
      if (hostname !== "fictional-team.cloudflareaccess.com") return deny();
      report("dns");
      const all = lookupOptions.all === true;
      suppliedLookup(hostname, { family: 4, hints: 0, all }, (error, address, family) => {
        if (error) {
          callbackLookup(new Error("Local lookup unavailable"));
          return;
        }
        const addresses = all ? address : [{ address, family }];
        if (
          !Array.isArray(addresses) ||
          addresses.length !== 1 ||
          !addresses[0] ||
          addresses[0].address !== "127.0.0.1" ||
          addresses[0].family !== 4
        ) {
          report("egress");
          callbackLookup(new Error("Test egress blocked"));
          return;
        }
        // Fresh literals only: callbacks may return mutable objects or getters.
        if (all) callbackLookup(null, [{ address: "127.0.0.1", family: 4 }]);
        else callbackLookup(null, "127.0.0.1", 4);
      });
    };
    permittedLookups.add(localLookup);
  }
  report("cert");
  const outgoing = originalRequest(
    {
      hostname: "fictional-team.cloudflareaccess.com",
      port,
      path: "/cdn-cgi/access/certs",
      method: "GET",
      lookup: localLookup,
      agent: false,
      signal: options.signal,
      timeout: options.timeout,
    },
    callback,
  );
  outgoing.prependListener("response", () => report("headers"));
  return outgoing;
}
http.request = deny;
http.get = deny;
https.request = route;
https.get = (...args) => {
  const request = route(...args);
  request.end();
  return request;
};
globalThis.fetch = async (input, options = {}) => {
  const request = new Request(input, options);
  if (
    request.url !== fixed ||
    request.method !== "GET" ||
    [...request.headers.keys()].some((name) =>
      ["authorization", "cookie", "cf-access-jwt-assertion"].includes(name),
    )
  )
    return deny();
  return new Promise((resolveResponse, reject) => {
    const outgoing = route(fixed, { signal: request.signal }, (response) => {
      if ([301, 302, 303, 307, 308].includes(response.statusCode) && response.headers.location) {
        if (request.redirect !== "manual") {
          response.destroy();
          // Default fetch follows redirects; record that forbidden attempt rather
          // than silently making an unsafe caller behave like redirect: manual.
          if (request.redirect === "follow") report("egress");
          reject(new Error("Test redirect rejected"));
          return;
        }
      }
      const { Readable } = require("node:stream");
      if ([204, 205, 304].includes(response.statusCode)) response.resume();
      resolveResponse(
        new Response(
          [204, 205, 304].includes(response.statusCode) ? null : Readable.toWeb(response),
          {
            status: response.statusCode,
            headers: response.headers,
          },
        ),
      );
    });
    outgoing.on("error", () => reject(new Error("Local certificate transport failed")));
    outgoing.end();
  });
};
class FixtureDate extends realDate {
  constructor(...args) {
    super(...(args.length ? args : [realDate.now() + wall]));
  }
  static now() {
    return realDate.now() + wall;
  }
}
globalThis.Date = FixtureDate;
Object.defineProperty(performance, "now", { value: () => realNow() + monotonic });
process.hrtime = (previous) => {
  const value = realBigint() + BigInt(monotonic) * 1000000n;
  const current = [Number(value / 1000000000n), Number(value % 1000000000n)];
  if (!previous) return current;
  let seconds = current[0] - previous[0];
  let nanos = current[1] - previous[1];
  if (nanos < 0) {
    seconds--;
    nanos += 1000000000;
  }
  return [seconds, nanos];
};
process.hrtime.bigint = () => realBigint() + BigInt(monotonic) * 1000000n;
process.on("message", (message) => {
  if (message.administrative !== "control") return;
  if (Number.isSafeInteger(message.wall) && message.wall >= 0) wall += message.wall;
  if (Number.isSafeInteger(message.monotonic) && message.monotonic >= 0)
    monotonic += message.monotonic;
  if (typeof message.stallDns === "boolean") stallDns = message.stallDns;
  process.send?.({
    administrative: "ack",
    id: message.id,
    wall: Date.now(),
    date: new Date().getTime(),
    monotonic: performance.now(),
    hrtime: process.hrtime(),
    bigint: String(process.hrtime.bigint()),
    real: realHrtime(),
  });
});
process.channel?.unref();
syncBuiltinESMExports();
