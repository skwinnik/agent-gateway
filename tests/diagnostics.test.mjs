import { test, expect } from "vite-plus/test";
import { createServer } from "node:http";
import { readFileSync, writeFileSync, rmSync, openSync, closeSync, constants } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import { fixture, launch, stop } from "./source-fixture.mjs";

const revision = "a".repeat(40);
async function server(handler) {
  const requests = [];
  const sockets = new Set();
  const instance = createServer((req, res) => {
    requests.push(`${req.method} ${req.url}`);
    handler(req, res);
  });
  instance.on("connection", (socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  await new Promise((resolve) => instance.listen(0, "127.0.0.1", resolve));
  return {
    origin: `http://127.0.0.1:${instance.address().port}`,
    requests,
    sockets,
    close: () =>
      new Promise((resolve) => {
        instance.close(resolve);
        instance.closeAllConnections();
        // HTTP upgrade sockets are excluded from closeAllConnections().
        for (const socket of sockets) socket.destroy();
      }),
  };
}
async function run(app, args) {
  const { dir, entry } = fixture(app);
  const process = launch(entry, args, {
    NODE_OPTIONS: `--require=${JSON.stringify(resolve("tests/fixtures/storage-offline.cjs"))}`,
    FORBID_SQLITE: "1",
    ...(args[0] === "check" ? { ALLOW_NETWORK: "1" } : {}),
  });
  try {
    return await process.done;
  } finally {
    await stop(process);
    rmSync(dir, { recursive: true, force: true });
  }
}
for (const app of ["agent-host", "telegram"]) {
  test(`${app} localhost preserves Host and exact requests`, async () => {
    const hosts = [];
    const local = await server((req, res) => {
      hosts.push(req.headers.host);
      res.end(req.url === "/healthz" ? "ok" : revision);
    });
    const origin = local.origin.replace("127.0.0.1", "localhost");
    try {
      const result = await run(app, ["check", "--gateway", origin]);
      console.log(
        `${app} localhost: startup=${result.startup.toFixed(1)}ms execution=${result.execution.toFixed(1)}ms exit=${result.code} signal=${result.signal} requests=${local.requests.length}`,
      );
      expect(result.code, result.stderr).toBe(0);
      expect(result.signal).toBe(null);
      expect(result.stderr).toBe("");
      expect(result.stdout).toBe(`${app}: gateway revision ${revision}\n`);
      expect(local.requests).toEqual(["GET /healthz", "GET /revision"]);
      expect(hosts).toEqual([new URL(origin).host, new URL(origin).host]);
      expect(result.startup).toBeLessThan(1000);
      expect(result.execution).toBeLessThanOrEqual(5000);
    } finally {
      await local.close();
    }
  });
  test(`${app} blocked native lookup obeys exit deadline`, async () => {
    const { dir, entry } = fixture(app);
    const fifo = join(dir, "lookup.fifo");
    const preload = join(dir, "lookup.cjs");
    const records = join(dir, "lookups.jsonl");
    let child;
    let releaseTimer;
    let releaseFd;
    try {
      // Linux FIFO open occupies a real libuv worker, including during process.exit.
      // No compiler, real DNS, network access, or child-side timer is involved.
      execFileSync("mkfifo", [fifo], { timeout: 1000 });
      writeFileSync(records, "");
      writeFileSync(
        preload,
        `const dns = require("node:dns");
const fs = require("node:fs");
const path = require("node:path");
const { syncBuiltinESMExports } = require("node:module");
dns.lookup = (hostname, options, callback) => {
  if (typeof options === "function") callback = options;
  fs.appendFileSync(path.join(__dirname, "lookups.jsonl"), JSON.stringify({ pid: process.pid, hostname }) + "\\n");
  fs.open(path.join(__dirname, "lookup.fifo"), "r", (error, fd) => {
    if (fd !== undefined) fs.closeSync(fd);
    callback(error || Object.assign(new Error("Synthetic lookup failure"), { code: "ENOTFOUND" }));
  });
};
syncBuiltinESMExports();
`,
      );
      child = launch(entry, ["check", "--gateway", "http://blocked.invalid"], {
        NODE_OPTIONS: `--require=${JSON.stringify(preload)}`,
      });
      // Release from the parent, even if the child is stuck in native shutdown.
      // O_RDWR | O_NONBLOCK also returns safely if a fixed checker already exited.
      releaseTimer = setTimeout(() => {
        releaseFd = openSync(fifo, constants.O_RDWR | constants.O_NONBLOCK);
      }, 6500);
      const result = await child.done;
      const lookups = readFileSync(records, "utf8")
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line));
      console.log(
        `${app} blocked native lookup: node=${process.version} startup=${result.startup.toFixed(1)}ms execution=${result.execution.toFixed(1)}ms exit=${result.code} signal=${result.signal} lookups=${lookups.length}`,
      );
      expect.soft(lookups).toHaveLength(1);
      for (const { pid, hostname } of lookups) {
        expect.soft(hostname).toBe("blocked.invalid");
        expect.soft(() => process.kill(pid, 0)).toThrowError(/ESRCH/);
      }
      expect.soft(() => process.kill(child.child.pid, 0)).toThrowError(/ESRCH/);
      expect.soft(result.code).toBe(1);
      expect.soft(result.signal).toBe(null);
      expect.soft(result.stdout).toBe("");
      expect.soft(result.stderr).toBe(`${app}: gateway check failed (deadline)\n`);
      expect.soft(result.startup).toBeLessThan(1000);
      expect.soft(result.execution).toBeGreaterThanOrEqual(4800);
      expect.soft(result.execution).toBeLessThanOrEqual(5000);
    } finally {
      clearTimeout(releaseTimer);
      if (child) await stop(child);
      if (releaseFd !== undefined) closeSync(releaseFd);
      rmSync(dir, { recursive: true, force: true });
    }
  }, 10000);
  test.each(["/healthz", "/revision"])(
    `${app} HTTP 101 upgrade on %s is a status failure`,
    async (path) => {
      let upgrades = 0;
      const local = await server((req, res) => {
        if (req.url === path) {
          upgrades++;
          res.writeHead(101, { Connection: "Upgrade", Upgrade: "websocket" });
          res.end();
        } else {
          res.end("ok");
        }
      });
      try {
        const result = await run(app, ["check", "--gateway", local.origin]);
        // Allow the server close event to arrive; inspect before forced cleanup.
        for (let attempt = 0; local.sockets.size && attempt < 25; attempt++) {
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        console.log(
          `${app} HTTP 101 ${path}: startup=${result.startup.toFixed(1)}ms execution=${result.execution.toFixed(1)}ms exit=${result.code} signal=${result.signal} requests=${local.requests.length} openSockets=${local.sockets.size}`,
        );
        expect.soft(upgrades).toBe(1);
        expect
          .soft(local.requests)
          .toEqual(path === "/healthz" ? ["GET /healthz"] : ["GET /healthz", "GET /revision"]);
        expect.soft(local.sockets.size).toBe(0);
        expect.soft(result.code).toBe(1);
        expect.soft(result.signal).toBe(null);
        expect.soft(result.stdout).toBe("");
        // Exact stderr excludes unsettled top-level-await warnings and duplicates.
        expect.soft(result.stderr).toBe(`${app}: gateway check failed (status)\n`);
        expect.soft(result.startup).toBeLessThan(1000);
        expect.soft(result.execution).toBeLessThan(1000);
      } finally {
        await local.close();
      }
    },
    10000,
  );
  test.each([{ args: [] }, { args: ["--help"] }])(
    `${app} offline identity $args`,
    async ({ args }) => {
      const result = await run(app, args);
      expect(result.code).toBe(0);
      expect(result.stderr).toBe("");
      expect(result.stdout).toContain(app);
      expect(result.stdout).toContain("check --gateway <origin>");
      expect(result.elapsed).toBeLessThan(2000);
    },
  );
  test(`${app} rejects arguments and raw invalid origins before requests`, async () => {
    const local = await server((req, res) => res.end("ok"));
    try {
      const invalid = [
        "",
        "check",
        "https:",
        "ftp://127.0.0.1",
        `${local.origin}?`,
        `${local.origin}#`,
        `${local.origin}/?`,
        `${local.origin}/#`,
        `${local.origin}/path`,
        `${local.origin}/..`,
        `${local.origin}/.`,
        `${local.origin}/%2e`,
        `${local.origin}//`,
        `${local.origin}\\`,
        `${local.origin}/\\`,
        `${local.origin}\n`,
        ` ${local.origin}`,
        `${local.origin}\t`,
        local.origin.replace("http:", "http:" + "/"),
        local.origin.replace("http://", "http://@"),
        local.origin.replace("http://", "http://user:pass@"),
        local.origin.replace("http://", "http:/"),
        `${local.origin}:`,
        "http://",
        "http://[::1",
        "http://127.0.0.1:99999",
      ];
      const cases = [
        ["unknown"],
        ["--help", "extra"],
        ["check"],
        ["check", "--gateway"],
        ["check", "--other", local.origin],
        ["check", "--gateway", local.origin, "--gateway", local.origin],
        ["check", "--gateway", local.origin, "extra"],
        ...invalid.map((origin) => ["check", "--gateway", origin]),
      ];
      for (const args of cases) {
        const result = await run(app, args);
        expect(result.code, JSON.stringify(args)).toBe(1);
        expect(result.stderr).toMatch(/origin|usage|argument/i);
      }
      expect(local.requests).toEqual([]);
    } finally {
      await local.close();
    }
  }, 15000);
  test.each(["", "/"])(`${app} exact probes with optional slash %j`, async (suffix) => {
    const local = await server((req, res) => res.end(req.url === "/healthz" ? "ok" : revision));
    try {
      const result = await run(app, ["check", "--gateway", local.origin + suffix]);
      expect(result.code, result.stderr).toBe(0);
      expect(result.stdout).toContain(app);
      expect(result.stdout).toContain(revision);
      expect(local.requests).toEqual(["GET /healthz", "GET /revision"]);
    } finally {
      await local.close();
    }
  });
  test.each([
    "health whitespace",
    "health BOM",
    "revision BOM",
    "revision newline",
    "revision uppercase",
    "revision short",
    "oversized",
    "stream oversized",
    "revision oversized",
    "revision stream oversized",
    "revision body stall",
    "revision redirect",
    "incomplete valid prefix",
    "revision incomplete valid prefix",
    "status",
    "revision status",
    "disconnect",
    "revision disconnect",
    "redirect",
    "headers stall",
    "body stall",
    "shared deadline",
  ])(
    `${app} rejects %s`,
    async (scenario) => {
      const timers = [];
      const target = await server((req, res) => res.end("ok"));
      const local = await server((req, res) => {
        const health = req.url === "/healthz";
        if (scenario === "headers stall") return;
        if (scenario === "body stall" || (scenario === "revision body stall" && !health)) {
          res.writeHead(200);
          res.write("o");
          return;
        }
        if (scenario === "shared deadline") {
          timers.push(setTimeout(() => res.end(health ? "ok" : revision), 2800));
          return;
        }
        if (scenario === "disconnect" || (scenario === "revision disconnect" && !health)) {
          res.writeHead(200, { "Content-Length": 100 });
          res.write("o");
          timers.push(setTimeout(() => res.destroy(), 10));
          return;
        }
        if (scenario === "redirect" || (scenario === "revision redirect" && !health)) {
          res.writeHead(302, { Location: target.origin });
          res.end();
          return;
        }
        if (scenario === "status" || (scenario === "revision status" && !health))
          res.statusCode = 503;
        if (
          scenario === "incomplete valid prefix" ||
          (scenario === "revision incomplete valid prefix" && !health)
        ) {
          res.writeHead(200, { "Content-Length": 100 });
          res.write(health ? "ok" : revision);
          timers.push(setTimeout(() => res.destroy(), 10));
          return;
        }
        if (
          scenario === "stream oversized" ||
          (scenario === "revision stream oversized" && !health)
        ) {
          res.write("x".repeat(1024));
          res.write("x");
          return;
        }
        const body =
          scenario === "oversized" || (scenario === "revision oversized" && !health)
            ? "x".repeat(1025)
            : health
              ? scenario === "health whitespace"
                ? "ok\n"
                : scenario === "health BOM"
                  ? "\ufeffok"
                  : "ok"
              : scenario === "revision BOM"
                ? "\ufeff" + revision
                : scenario === "revision newline"
                  ? revision + "\n"
                  : scenario === "revision uppercase"
                    ? revision.toUpperCase()
                    : scenario === "revision short"
                      ? "a"
                      : revision;
        res.end(body);
      });
      try {
        const result = await run(app, ["check", "--gateway", local.origin]);
        expect(result.code, result.stderr).toBe(1);
        expect(result.signal).toBe(null);
        expect(result.stdout).toBe("");
        const category =
          scenario.includes("stall") || scenario === "shared deadline"
            ? "deadline"
            : scenario.includes("oversized")
              ? "body too large"
              : scenario.includes("redirect")
                ? "redirect"
                : scenario.includes("status")
                  ? "status"
                  : scenario.includes("disconnect") || scenario.includes("incomplete")
                    ? "incomplete body"
                    : scenario.startsWith("health")
                      ? "invalid health body"
                      : "invalid revision body";
        expect(result.stderr.trim()).toBe(`${app}: gateway check failed (${category})`);
        if (!scenario.includes("stall") && scenario !== "shared deadline")
          expect(result.execution).toBeLessThan(1000);
        expect(result.startup).toBeLessThan(1000);
        expect(result.execution).toBeLessThanOrEqual(5000);
        if (scenario.includes("stall") || scenario === "shared deadline")
          expect(result.execution).toBeGreaterThanOrEqual(4800);
        expect(target.requests).toEqual([]);
        expect(local.requests).toEqual(
          scenario.startsWith("revision") || scenario === "shared deadline"
            ? ["GET /healthz", "GET /revision"]
            : ["GET /healthz"],
        );
        console.log(
          `${app} ${scenario}: startup=${result.startup.toFixed(1)}ms execution=${result.execution.toFixed(1)}ms requests=${local.requests.length}`,
        );
      } finally {
        timers.forEach(clearTimeout);
        await local.close();
        await target.close();
      }
    },
    8000,
  );
  test(`${app} connection refusal is bounded`, async () => {
    const local = await server(() => {});
    await local.close();
    const result = await run(app, ["check", "--gateway", local.origin]);
    expect(result.code).toBe(1);
    expect(result.stderr.trim()).toBe(`${app}: gateway check failed (transport)`);
    expect(result.execution).toBeLessThanOrEqual(5000);
  });
}

test("rejects success when the monotonic deadline passes before the timer runs", async () => {
  const local = await server((req, res) => res.end(req.url === "/healthz" ? "ok" : revision));
  const { dir, entry } = fixture("agent-host");
  // Advance only the checker clock; real subprocess and harness timers remain unchanged.
  writeFileSync(
    entry,
    "let ticks = 0; performance.now = () => ++ticks === 1 ? 0 : 5001;\n" +
      readFileSync(entry, "utf8"),
  );
  const child = launch(entry, ["check", "--gateway", local.origin]);
  try {
    const result = await child.done;
    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr.trim()).toBe("agent-host: gateway check failed (deadline)");
    expect(result.execution).toBeLessThan(1000);
  } finally {
    await stop(child);
    rmSync(dir, { recursive: true, force: true });
    await local.close();
  }
});
