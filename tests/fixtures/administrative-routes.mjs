import { test, expect } from "vite-plus/test";
import { join } from "node:path";
import { openStore } from "../../packages/process-storage/src/index.mjs";
import {
  successfulResource,
  withAdministration as runAdministration,
} from "./administrative-scenarios.mjs";
import {
  resources,
  settings,
  signer,
  rawRequest,
  withGateway as runGateway,
  startupOutcome,
} from "./administrative-http.mjs";

export function administrativeRoutes(options = {}) {
  const withGateway = (config, run, extra = {}) =>
    runGateway(config, run, { ...options, ...extra });
  const withAdministration = (run, extra = {}) => runAdministration(run, { ...options, ...extra });
  const config = settings();
  const signed = signer(config);
  const host = ["Host", config.GATEWAY_ADMIN_HOST];
  const credentials = () => [host, ["Cf-Access-Jwt-Assertion", signed.assertion()]];
  function empty(response, status) {
    expect(response.status).toBe(status);
    expect(response.body.length).toBe(0);
    expect(response.headers.location === undefined).toBe(true);
    expect(response.headers["www-authenticate"] === undefined).toBe(true);
  }

  test("administration absent preserves all five disabled resources and public probes", async () => {
    await withGateway({}, async (gateway) => {
      for (const target of resources) {
        const response = await rawRequest(target, { headers: credentials() });
        empty(response, 404);
        expect(response.headers["cache-control"] === "no-store").toBe(true);
      }
      for (const [target, body] of [
        ["/healthz", "ok"],
        ["/revision", options.revision ?? "a".repeat(40)],
      ]) {
        const response = await rawRequest(target, { headers: [host] });
        expect(response.status).toBe(200);
        expect(response.body === body).toBe(true);
      }
      expect(gateway.egress()).toBe(0);
    });
  });

  test("signed unknown raw routes and methods perform no authorization egress", async () => {
    await withGateway(config, async (gateway) => {
      const targets = [
        ...resources.flatMap((path) => [`${path}?`, `${path}?x=1`, `${path}/`]),
        "/HEALTHZ",
        "/healthz?",
        "/healthz/",
        "/revision?",
        "/Revision",
        "/%61pi/admin/status",
        "/api/admin/../admin/status",
        "//api/admin/status",
        "/api/admin/unknown",
        "/assets/unknown.js",
        "/ASSETS/admin.css",
        "http://console.example.test/api/admin/status",
      ];
      for (const target of targets)
        empty(await rawRequest(target, { headers: credentials() }), 404);
      for (const method of ["HEAD", "POST", "PUT", "DELETE", "OPTIONS", "PATCH"])
        for (const target of [...resources, "/healthz", "/revision"])
          empty(await rawRequest(target, { method, headers: credentials() }), 404);
      expect(gateway.egress()).toBe(0);
    });
  });

  test.each(resources)("protected resource denies missing assertion: %s", async (target) => {
    await withGateway(config, async (gateway) => {
      const response = await rawRequest(target, { headers: [host] });
      expect(gateway.egress()).toBe(0);
      empty(response, 403);
      expect(response.headers["cache-control"] === "no-store").toBe(true);
    });
  });

  const headerCases = [
    [
      "wrong host with forwarded identity",
      () => [
        ["Host", "other.example.test"],
        ["X-Forwarded-Host", config.GATEWAY_ADMIN_HOST],
        ["Forwarded", `host=${config.GATEWAY_ADMIN_HOST}`],
        ["Cf-Access-Jwt-Assertion", signed.assertion()],
      ],
      404,
    ],
    [
      "late duplicate host",
      () => [...credentials(), ...Array.from({ length: 1100 }, () => ["X", "a"]), host],
      404,
    ],
    [
      "late duplicate assertion",
      () => [
        ...credentials(),
        ...Array.from({ length: 1100 }, () => ["X", "a"]),
        ["Cf-Access-Jwt-Assertion", signed.assertion()],
      ],
      403,
    ],
    ["wrong host", () => [["Host", "other.example.test"]], 404],
    ["host port", () => [["Host", `${config.GATEWAY_ADMIN_HOST}:8080`]], 404],
    ["host case", () => [["Host", config.GATEWAY_ADMIN_HOST.toUpperCase()]], 404],
    ["duplicate host", () => [host, ["hOsT", config.GATEWAY_ADMIN_HOST]], 404],
    [
      "combined host",
      () => [["Host", `${config.GATEWAY_ADMIN_HOST},${config.GATEWAY_ADMIN_HOST}`]],
      404,
    ],
    [
      "duplicate assertion",
      () => [...credentials(), ["cF-aCcEsS-jWt-AsSeRtIoN", signed.assertion()]],
      403,
    ],
    [
      "combined assertion",
      () => [host, ["Cf-Access-Jwt-Assertion", [signed.assertion(), signed.assertion()].join(",")]],
      403,
    ],
    [
      "malformed assertion",
      () => [
        host,
        ["Cf-Access-Jwt-Assertion", Buffer.from("invalid compact").toString("base64url")],
      ],
      403,
    ],
  ];
  test.each(headerCases)(
    "raw cardinality rejects %s without fetching",
    async (_label, headers, status) => {
      await withGateway(config, async (gateway) => {
        const response = await rawRequest("/api/admin/status", { headers: headers() });
        expect(gateway.egress()).toBe(0);
        empty(response, status);
        expect(response.headers["cache-control"] === "no-store").toBe(true);
      });
    },
  );

  test.each(["missing host", "oversized header"])(
    "parser boundary discloses no administrative data: %s",
    async (kind) => {
      await withGateway(config, async (gateway) => {
        const response = await rawRequest("/api/admin/status", {
          headers: kind === "missing host" ? [] : [host, ["X-Padding", "x".repeat(20000)]],
        });
        expect(response.status >= 400 && response.status < 500).toBe(true);
        expect(response.body.length).toBe(0);
        expect(gateway.egress()).toBe(0);
      });
    },
  );

  const invalid = [
    ...Object.keys(config).flatMap((key) =>
      [" ", "\n", "\t"].map((suffix, i) => [
        `untrimmed ${key} ${i}`,
        { ...config, [key]: config[key] + suffix },
      ]),
    ),
    ...Object.keys(config).map((key) => [`empty ${key}`, { ...config, [key]: "" }]),
    ...Object.keys(config).map((key) => [`partial ${key}`, { [key]: config[key] }]),
    ...[
      "UPPER.example.test",
      "127.0.0.1",
      "[::1]",
      "console\n.example.test",
      "console.example.test:8080",
      "https://console.example.test",
      "console.example.test.",
      "-bad.example.test",
      "console..test",
      `${"a".repeat(64)}.test`,
      `${("a".repeat(63) + ".").repeat(4)}test`,
    ].map((value, i) => [`host shape ${i}`, { ...config, GATEWAY_ADMIN_HOST: value }]),
    ...[
      "http://fictional-team.cloudflareaccess.com",
      "https://fictional-team.cloudflareaccess.com/",
      "https://a.b.cloudflareaccess.com",
      "https://fictional-team.cloudflareaccess.com:443",
      "https://fictional-team.cloudflareaccess.com?x=1",
      "https://fictional-team.cloudflareaccess.com#x",
      "https://user@fictional-team.cloudflareaccess.com",
    ].map((value, i) => [`issuer shape ${i}`, { ...config, GATEWAY_ACCESS_ISSUER: value }]),
    ...[() => "A".repeat(64), () => "a".repeat(63), () => "a".repeat(65), () => "g".repeat(64)].map(
      (value, i) => [`audience shape ${i}`, { ...config, GATEWAY_ACCESS_AUD: value() }],
    ),
    ...[
      "operator",
      "operator@127.0.0.1",
      "operator@[::1]",
      ".operator@example.test",
      "operator.@example.test",
      "op..erator@example.test",
      "@example.test",
      "operator@",
      "operator@example.test,other@example.test",
      "operator @example.test",
      "operator@@example.test",
      "operator@example.test;other@example.test",
      "operator@example.test.",
      "operator\u007f@example.test",
      "opérateur@example.test",
      "operator@-bad.test",
      `${"x".repeat(250)}@example.test`,
    ].map((value, i) => [`email shape ${i}`, { ...config, GATEWAY_ADMIN_EMAIL: value }]),
  ];
  test.each(
    invalid.flatMap(([label, environment]) => [
      ["diskless", label, environment, false],
      ["configured", label, environment, true],
    ]),
  )(
    "invalid serving configuration fails before listen: %s %s",
    async (_mode, _label, environment, configured) => {
      await withGateway(
        environment,
        async (gateway) => {
          expect(await startupOutcome(gateway)).toBe("exited");
          const result = await gateway.done;
          expect(result.code).toBe(1);
          expect(result.stdout.length).toBe(0);
          expect(result.stderr === "gateway: administrative configuration invalid\n").toBe(true);
          expect(gateway.egress()).toBe(0);
          expect(gateway.events.storage).toBe(0);
          expect(gateway.events.listen).toBe(0);
        },
        {
          startup: false,
          args: (source) => (configured ? ["--state-dir", join(source.dir, "state")] : []),
        },
      );
    },
  );

  test("enabled probes bypass credentials and key retrieval", async () => {
    await withGateway(config, async (gateway) => {
      for (const [target, body] of [
        ["/healthz", "ok"],
        ["/revision", options.revision ?? "a".repeat(40)],
      ]) {
        const response = await rawRequest(target, { headers: [["Host", "other.example.test"]] });
        expect(response.status).toBe(200);
        expect(response.body === body).toBe(true);
      }
      expect(gateway.egress()).toBe(0);
    });
  });

  test("each authorized resource returns its exact no-store content", async () => {
    await withAdministration(async (g) => {
      for (const target of resources) {
        const response = await g.request(undefined, { target }).done;
        successfulResource(response, g, target);
        expect(response.headers["cache-control"] === "no-store").toBe(true);
      }
      expect(g.service.calls()).toBe(1);
    });
  });

  test("assertion after many small headers remains visible within the byte cap", async () => {
    await withAdministration(async (g) => {
      const response = await rawRequest("/api/admin/status", {
        headers: [
          ["Host", g.config.GATEWAY_ADMIN_HOST],
          ...Array.from({ length: 1100 }, () => ["X", "a"]),
          ["Cf-Access-Jwt-Assertion", g.key.assertion()],
        ],
      });
      successfulResource(response, g);
      expect(response.headers["cache-control"] === "no-store").toBe(true);
      expect(g.service.calls()).toBe(1);
    });
  });

  test.each(["help", "invalid", "init", "status"])(
    "offline command ignores invalid administration: %s",
    async (kind) => {
      await withGateway(
        { GATEWAY_ADMIN_HOST: "" },
        async (gateway) => {
          expect(await startupOutcome(gateway)).toBe("exited");
          const result = await gateway.done;
          expect(result.code).toBe(kind === "invalid" ? 1 : 0);
          expect(result.stderr.includes("administrative")).toBe(false);
          expect(gateway.events.listen).toBe(0);
          expect(gateway.egress()).toBe(0);
          if (kind === "help") expect(result.stdout.startsWith("gateway\nUsage:")).toBe(true);
          if (kind === "invalid")
            expect(
              result.stderr ===
                "Invalid arguments. Usage: gateway [--state-dir <absolute-directory>]\n",
            ).toBe(true);
          if (kind === "init")
            expect(result.stdout === "gateway: storage initialized\n").toBe(true);
          if (kind === "status")
            expect(JSON.parse(result.stdout).validation === "valid").toBe(true);
          if (kind === "help" || kind === "invalid") expect(gateway.events.storage).toBe(0);
          else expect(gateway.events.storage).toBe(1);
        },
        {
          startup: false,
          args: (source) =>
            kind === "help"
              ? ["--help"]
              : kind === "invalid"
                ? ["--invalid"]
                : ["storage", kind, "--state-dir", join(source.dir, "state")],
          prepare: (source) => {
            if (kind === "status")
              openStore({
                role: "gateway",
                stateDir: join(source.dir, "state"),
                create: true,
              }).close();
          },
        },
      );
    },
  );

  test("configured email preserves exact case", async () => {
    await withAdministration(
      async (g) => {
        const eligible = await g.request().done;
        successfulResource(eligible, g);
        expect(eligible.headers["cache-control"] === "no-store").toBe(true);
        empty(
          await g.request(g.key.assertion({ email: g.config.GATEWAY_ADMIN_EMAIL.toLowerCase() }))
            .done,
          403,
        );
        expect(g.service.calls()).toBe(1);
      },
      { configuration: { GATEWAY_ADMIN_EMAIL: "Operator@Example.TEST" } },
    );
  });
}
