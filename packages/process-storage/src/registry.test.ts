import { createHash, randomBytes, randomUUID, X509Certificate } from "node:crypto";
import { copyFileSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { readFileSync, writeFileSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, test } from "vite-plus/test";
import { inspectStore, openStore } from "./index.ts";

function fixture(role: "gateway" | "agent-host" | "telegram", run: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "store-"));
  try {
    const store = openStore({ role, stateDir: dir, create: true });
    store.close();
    run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
function issuer(dir: string): { privateKeyPem: string; issuerCertificatePem: string } {
  const key = join(dir, "issuer.key");
  const cert = join(dir, "issuer.crt");
  const result = spawnSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "ec",
      "-pkeyopt",
      "ec_paramgen_curve:prime256v1",
      "-nodes",
      "-subj",
      "/CN=Agent Gateway Enrollment CA",
      "-addext",
      "basicConstraints=critical,CA:TRUE,pathlen:0",
      "-keyout",
      key,
      "-out",
      cert,
    ],
    { timeout: 5000, stdio: "ignore" },
  );
  if (result.status !== 0) throw new Error("Issuer fixture unavailable");
  return {
    privateKeyPem: readFileSync(key, "utf8"),
    issuerCertificatePem: readFileSync(cert, "utf8"),
  };
}
function leaf(
  dir: string,
  id: string,
): { certificatePem: string; spkiSha256: string; privateKeyPem: string } {
  const key = join(dir, "leaf.key");
  const csr = join(dir, "leaf.csr");
  const cert = join(dir, "leaf.crt");
  const ext = join(dir, "leaf.ext");
  writeFileSync(
    ext,
    `basicConstraints=CA:FALSE\nkeyUsage=digitalSignature\nextendedKeyUsage=clientAuth\nsubjectAltName=URI:urn:agent-gateway:agent:${id}\n`,
  );
  const request = spawnSync(
    "openssl",
    [
      "req",
      "-new",
      "-newkey",
      "ec",
      "-pkeyopt",
      "ec_paramgen_curve:prime256v1",
      "-nodes",
      "-subj",
      `/CN=${id}`,
      "-keyout",
      key,
      "-out",
      csr,
    ],
    { timeout: 5000, stdio: "ignore" },
  );
  const signed = spawnSync(
    "openssl",
    [
      "x509",
      "-req",
      "-in",
      csr,
      "-CA",
      join(dir, "issuer.crt"),
      "-CAkey",
      join(dir, "issuer.key"),
      "-set_serial",
      "1",
      "-days",
      "1",
      "-extfile",
      ext,
      "-out",
      cert,
    ],
    { timeout: 5000, stdio: "ignore" },
  );
  if (request.status !== 0 || signed.status !== 0) throw new Error("Leaf fixture unavailable");
  const certificatePem = readFileSync(cert, "utf8");
  const spkiSha256 = createHash("sha256")
    .update(new X509Certificate(certificatePem).publicKey.export({ type: "spki", format: "der" }))
    .digest("hex");
  return { certificatePem, spkiSha256, privateKeyPem: readFileSync(key, "utf8") };
}

function stateBytes(dir: string): Map<string, string> {
  const files = readdirSync(dir).filter((name: string) => name.startsWith("state.sqlite"));
  return new Map(
    files.map((name: string) => [
      name,
      createHash("sha256")
        .update(readFileSync(join(dir, name)))
        .digest("hex"),
    ]),
  );
}

test("gateway v1 migrates to v3 only on explicit registry initialization", () => {
  fixture("gateway", (dir) => {
    const before = inspectStore({ role: "gateway", stateDir: dir });
    expect(before.schemaVersion).toBe(1);
    const store = openStore({ role: "gateway", stateDir: dir });
    expect(store.metadata.schemaVersion).toBe(1);
    store.transaction((tx) => tx.initializeRegistry(issuer(dir)));
    expect(store.metadata.schemaVersion).toBe(3);
    expect(store.metadata.identity).toBe(before.identity);
    expect(store.metadata.synchronous).toBe(2);
    expect(store.transaction((tx) => tx.registrySnapshot(0))).toEqual({
      defaultTtlMinutes: 15,
      links: [],
      agents: [],
    });
    expect(store.transaction((tx) => tx.readIssuer())?.issuerCertificatePem).toBeTruthy();
    store.close();
    expect(inspectStore({ role: "gateway", stateDir: dir }).schemaVersion).toBe(3);
    expect(() => inspectStore({ role: "agent-host", stateDir: dir })).toThrow();
    expect(statSync(join(dir, "state.sqlite")).mode & 0o777).toBe(0o600);
  });
});

test("registry bounds, expiry, revoke and rollback are synchronous", () => {
  fixture("gateway", (dir) => {
    const store = openStore({ role: "gateway", stateDir: dir });
    store.transaction((tx) => tx.initializeRegistry(issuer(dir)));
    expect(() => store.transaction((tx) => tx.setDefaultTtl(0))).toThrow();
    store.close();
    const active = openStore({ role: "gateway", stateDir: dir });
    active.transaction((tx) => tx.setDefaultTtl(60));
    const id = randomUUID();
    const tokenDigest = randomBytes(32).toString("hex");
    expect(active.transaction((tx) => tx.issueLink({ id, tokenDigest, now: 1000 }))).toEqual({
      id,
      expiresAt: 3601000,
    });
    expect(active.transaction((tx) => tx.canEnroll(tokenDigest, 1000))).toBe(true);
    expect(active.transaction((tx) => tx.revokeLink(id, 1000))).toBe(true);
    expect(active.transaction((tx) => tx.canEnroll(tokenDigest, 1000))).toBe(false);
    expect(active.transaction((tx) => tx.registrySnapshot(1000).links)).toEqual([]);
    active.close();
  });
});

test("host pending identity survives reopen and completion preserves key", () => {
  fixture("agent-host", (dir) => {
    const privateKeyPem = issuer(dir).privateKeyPem;
    const store = openStore({ role: "agent-host", stateDir: dir });
    store.transaction((tx) =>
      tx.beginHostIdentity({ origin: "https://agent.example", privateKeyPem }),
    );
    const pending = store.transaction((tx) => tx.readHostIdentity());
    expect(pending?.state).toBe("pending");
    expect(pending?.origin).toBe("https://agent.example");
    expect(pending?.privateKeyPem === privateKeyPem).toBe(true);
    store.close();
    const reopened = openStore({ role: "agent-host", stateDir: dir });
    expect(reopened.transaction((tx) => tx.readHostIdentity())?.state).toBe("pending");
    expect(() =>
      reopened.transaction((tx) =>
        tx.beginHostIdentity({ origin: "https://other.example", privateKeyPem: "other" }),
      ),
    ).toThrow();
    reopened.close();
    expect(inspectStore({ role: "agent-host", stateDir: dir }).schemaVersion).toBe(2);
  });
});

test("canonical host DNS accepts punycode and 253 characters but rejects long labels", () => {
  fixture("agent-host", (dir) => {
    const privateKeyPem = issuer(dir).privateKeyPem;
    const longOrigin = `https://${"a".repeat(63)}.${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(61)}`;
    for (const invalid of [
      `https://${"a".repeat(64)}.example`,
      "https://bad-.example",
      `https://${"a".repeat(63)}.${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(62)}`,
    ]) {
      const attempt = openStore({ role: "agent-host", stateDir: dir });
      expect(() =>
        attempt.transaction((tx) => tx.beginHostIdentity({ origin: invalid, privateKeyPem })),
      ).toThrow();
      attempt.close();
    }
    const store = openStore({ role: "agent-host", stateDir: dir });
    store.transaction((tx) => tx.beginHostIdentity({ origin: longOrigin, privateKeyPem }));
    store.close();
    const reopened = openStore({ role: "agent-host", stateDir: dir });
    expect(reopened.transaction((tx) => tx.readHostIdentity())?.origin).toBe(longOrigin);
    reopened.close();
  });
  fixture("agent-host", (dir) => {
    const store = openStore({ role: "agent-host", stateDir: dir });
    store.transaction((tx) =>
      tx.beginHostIdentity({
        origin: "https://xn--bcher-kva.example",
        privateKeyPem: issuer(dir).privateKeyPem,
      }),
    );
    store.close();
    expect(inspectStore({ role: "agent-host", stateDir: dir }).schemaVersion).toBe(2);
  });
});

test("telegram v1 and wrong roles reject registry and host operations", () => {
  fixture("telegram", (dir) => {
    const ca = issuer(dir);
    const reject = (operation: (store: ReturnType<typeof openStore>) => void): void => {
      const store = openStore({ role: "telegram", stateDir: dir });
      expect(store.metadata.schemaVersion).toBe(1);
      expect(() => operation(store)).toThrow();
      store.close();
    };
    reject((store) => {
      store.transaction((tx) => tx.readIssuer());
    });
    reject((store) => {
      store.transaction((tx) => tx.readHostIdentity());
    });
    reject((store) => {
      store.transaction((tx) => tx.initializeRegistry(ca));
    });
    reject((store) => {
      store.transaction((tx) =>
        tx.beginHostIdentity({ origin: "https://agent.example", privateKeyPem: ca.privateKeyPem }),
      );
    });
    expect(inspectStore({ role: "telegram", stateDir: dir }).schemaVersion).toBe(1);
  });
  fixture("gateway", (dir) => {
    const ca = issuer(dir);
    const first = openStore({ role: "gateway", stateDir: dir });
    expect(() => first.transaction((tx) => tx.readHostIdentity())).toThrow();
    first.close();
    const second = openStore({ role: "gateway", stateDir: dir });
    expect(() =>
      second.transaction((tx) =>
        tx.beginHostIdentity({ origin: "https://agent.example", privateKeyPem: ca.privateKeyPem }),
      ),
    ).toThrow();
    second.close();
  });
  fixture("agent-host", (dir) => {
    const ca = issuer(dir);
    const first = openStore({ role: "agent-host", stateDir: dir });
    expect(() => first.transaction((tx) => tx.readIssuer())).toThrow();
    first.close();
    const second = openStore({ role: "agent-host", stateDir: dir });
    expect(() => second.transaction((tx) => tx.initializeRegistry(ca))).toThrow();
    second.close();
  });
});

test("enrollment consumes one link and persists the assignment across reopen", () => {
  fixture("gateway", (dir) => {
    const ca = issuer(dir);
    const store = openStore({ role: "gateway", stateDir: dir });
    store.transaction((tx) => tx.initializeRegistry(ca));
    const tokenDigest = randomBytes(32).toString("hex");
    const agentId = randomUUID();
    const { certificatePem, spkiSha256 } = leaf(dir, agentId);
    const now = Date.now();
    const issued = store.transaction((tx) => tx.issueLink({ id: randomUUID(), tokenDigest, now }));
    expect(issued).not.toBeNull();
    expect(
      store.transaction((tx) =>
        tx.consumeLink(
          {
            tokenDigest,
            agentId,
            spkiSha256,
            certificatePem,
            issuerCertificatePem: ca.issuerCertificatePem,
            expiresAt: now + 60000,
          },
          now,
        ),
      ),
    ).toBe("registered");
    expect(
      store.transaction((tx) =>
        tx.consumeLink(
          {
            tokenDigest,
            agentId: randomUUID(),
            spkiSha256,
            certificatePem,
            issuerCertificatePem: ca.issuerCertificatePem,
            expiresAt: now + 60000,
          },
          now,
        ),
      ),
    ).toBe("denied");
    store.close();
    const reopened = openStore({ role: "gateway", stateDir: dir });
    expect(reopened.transaction((tx) => tx.canEnroll(tokenDigest, now))).toBe(false);
    expect(reopened.transaction((tx) => tx.registrySnapshot(now).agents)).toEqual([
      { id: agentId, createdAt: now, disabled: false, online: false },
    ]);
    expect(reopened.transaction((tx) => tx.setAgentDisabled(agentId, true))).toBe(true);
    reopened.close();
    const final = openStore({ role: "gateway", stateDir: dir });
    expect(final.transaction((tx) => tx.registrySnapshot(now).agents[0]?.disabled)).toBe(true);
    final.close();
  });
});

test("100 active links fit the bounded list and capacity does not write", () => {
  fixture("gateway", (dir) => {
    const store = openStore({ role: "gateway", stateDir: dir });
    store.transaction((tx) => tx.initializeRegistry(issuer(dir)));
    for (let index = 0; index < 100; index++) {
      expect(
        store.transaction((tx) =>
          tx.issueLink({
            id: randomUUID(),
            tokenDigest: randomBytes(32).toString("hex"),
            now: index,
          }),
        ),
      ).not.toBeNull();
    }
    const before = store.transaction((tx) => tx.registrySnapshot(100));
    expect(before.links).toHaveLength(100);
    expect(Buffer.byteLength(JSON.stringify(before))).toBeLessThan(128 * 1024);
    expect(
      store.transaction((tx) =>
        tx.issueLink({ id: randomUUID(), tokenDigest: randomBytes(32).toString("hex"), now: 100 }),
      ),
    ).toBeNull();
    expect(store.transaction((tx) => tx.registrySnapshot(100))).toEqual(before);
    store.close();
  });
});

test("real consume crashes preserve assignment and link as one commit", async () => {
  for (const stage of ["before", "after", "ack"]) {
    const dir = mkdtempSync(join(tmpdir(), "consume-"));
    try {
      const created = openStore({ role: "gateway", stateDir: dir, create: true });
      created.close();
      const setup = openStore({ role: "gateway", stateDir: dir });
      setup.transaction((tx) => tx.initializeRegistry(issuer(dir)));
      const id = randomUUID();
      const tokenDigest = randomBytes(32).toString("hex");
      leaf(dir, id);
      const now = Date.now();
      setup.transaction((tx) => tx.issueLink({ id: randomUUID(), tokenDigest, now }));
      setup.close();
      const result = await new Promise<{
        code: number | null;
        signal: NodeJS.Signals | null;
        ack: boolean;
        timedOut: boolean;
      }>((resolve, reject) => {
        const child = spawn(
          process.execPath,
          [
            new URL("./registry-crash-child.ts", import.meta.url).pathname,
            dir,
            stage,
            id,
            tokenDigest,
            String(now),
          ],
          { stdio: ["ignore", "pipe", "ignore"], env: {} },
        );
        let ack = false;
        let timedOut = false;
        const timer = setTimeout(() => {
          timedOut = true;
          child.kill("SIGKILL");
        }, 5000);
        child.stdout.setEncoding("utf8");
        child.stdout.on("data", (value: string) => {
          if (value !== "ack" || stage !== "ack" || ack) {
            child.kill("SIGKILL");
            reject(new Error("Unexpected child output"));
            return;
          }
          ack = true;
          child.kill("SIGKILL");
        });
        child.once("error", (error) => {
          clearTimeout(timer);
          reject(error);
        });
        child.once("close", (code, signal) => {
          clearTimeout(timer);
          resolve({ code, signal, ack, timedOut });
        });
      });
      expect(result.timedOut).toBe(false);
      expect(result.code).toBeNull();
      expect(result.signal).toBe("SIGKILL");
      expect(result.ack).toBe(stage === "ack");
      expect(inspectStore({ role: "gateway", stateDir: dir }).schemaVersion).toBe(3);
      const reopened = openStore({ role: "gateway", stateDir: dir });
      expect(reopened.transaction((tx) => tx.canEnroll(tokenDigest, 1000))).toBe(
        stage === "before",
      );
      expect(reopened.transaction((tx) => tx.registrySnapshot(now).links.length)).toBe(
        stage === "before" ? 1 : 0,
      );
      expect(
        reopened.transaction((tx) => tx.registrySnapshot(now).agents.map((agent) => agent.id)),
      ).toEqual(stage === "before" ? [] : [id]);
      reopened.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}, 20000);

test("interrupted v1 to v3 migration reopens as complete v1 or v3", () => {
  for (const stage of ["migrate-before", "migrate-after", "migrate-ack"]) {
    fixture("gateway", (dir) => {
      const initial = inspectStore({ role: "gateway", stateDir: dir });
      issuer(dir);
      const child = spawnSync(
        process.execPath,
        [new URL("./registry-crash-child.ts", import.meta.url).pathname, dir, stage],
        { timeout: 5000, encoding: "utf8", maxBuffer: 128, env: {} },
      );
      expect(child.signal).toBe("SIGKILL");
      expect(stage === "migrate-ack" ? child.stdout : "").toBe(
        stage === "migrate-ack" ? "ack" : "",
      );
      const expected = stage === "migrate-before" ? 1 : 3;
      const recovered = inspectStore({ role: "gateway", stateDir: dir });
      expect(recovered.schemaVersion).toBe(expected);
      expect(recovered.identity).toBe(initial.identity);
      const store = openStore({ role: "gateway", stateDir: dir });
      expect(store.metadata.schemaVersion).toBe(expected);
      store.close();
    });
  }
});

test("v1 and v3 inspection leaves original bytes and sidecars unchanged", () => {
  fixture("gateway", (dir) => {
    for (const version of [1, 2]) {
      if (version === 2) {
        const store = openStore({ role: "gateway", stateDir: dir });
        store.transaction((tx) => tx.initializeRegistry(issuer(dir)));
        store.close();
      }
      const before = stateBytes(dir);
      expect(inspectStore({ role: "gateway", stateDir: dir }).schemaVersion).toBe(
        version === 2 ? 3 : 1,
      );
      expect(stateBytes(dir)).toEqual(before);
      expect(() => inspectStore({ role: "agent-host", stateDir: dir })).toThrow();
      expect(stateBytes(dir)).toEqual(before);
    }
  });
});

test("invalid schema and unsafe permissions fail without mutation", () => {
  fixture("gateway", (dir) => {
    const file = join(dir, "state.sqlite");
    chmodSync(file, 0o644);
    const unsafe = stateBytes(dir);
    expect(() => inspectStore({ role: "gateway", stateDir: dir })).toThrow();
    expect(stateBytes(dir)).toEqual(unsafe);
    chmodSync(file, 0o600);
    const db = new DatabaseSync(file);
    db.exec("CREATE TABLE foreign_table (id INTEGER)");
    db.close();
    const invalid = stateBytes(dir);
    expect(() => inspectStore({ role: "gateway", stateDir: dir })).toThrow();
    expect(stateBytes(dir)).toEqual(invalid);
  });
});

test("host completion binds certificate, issuer, origin and pending key", () => {
  fixture("agent-host", (dir) => {
    const ca = issuer(dir);
    const agentId = randomUUID();
    const identity = leaf(dir, agentId);
    const store = openStore({ role: "agent-host", stateDir: dir });
    store.transaction((tx) =>
      tx.beginHostIdentity({
        origin: "https://agent.example",
        privateKeyPem: identity.privateKeyPem,
      }),
    );
    store.close();
    const pending = openStore({ role: "agent-host", stateDir: dir });
    const issuerFingerprint = createHash("sha256")
      .update(new X509Certificate(ca.issuerCertificatePem).raw)
      .digest("hex");
    expect(() =>
      pending.transaction((tx) =>
        tx.completeHostIdentity({
          origin: "https://wrong.example",
          agentId,
          certificatePem: identity.certificatePem,
          issuerCertificatePem: ca.issuerCertificatePem,
          issuerFingerprint,
        }),
      ),
    ).toThrow();
    pending.close();
    const active = openStore({ role: "agent-host", stateDir: dir });
    expect(active.transaction((tx) => tx.readHostIdentity())?.state).toBe("pending");
    active.transaction((tx) =>
      tx.completeHostIdentity({
        origin: "https://agent.example",
        agentId,
        certificatePem: identity.certificatePem,
        issuerCertificatePem: ca.issuerCertificatePem,
        issuerFingerprint,
      }),
    );
    const completed = active.transaction((tx) => tx.readHostIdentity());
    expect(completed?.state).toBe("enrolled");
    expect(completed?.privateKeyPem === identity.privateKeyPem).toBe(true);
    active.close();
    expect(inspectStore({ role: "agent-host", stateDir: dir }).schemaVersion).toBe(2);
  });
});

test("full 100-link and 1000-agent projection stays below 128 KiB and capacity is atomic", () => {
  fixture("gateway", (dir) => {
    const ca = issuer(dir);
    const store = openStore({ role: "gateway", stateDir: dir });
    store.transaction((tx) => tx.initializeRegistry(ca));
    const now = Date.now();
    const tokenDigest = randomBytes(32).toString("hex");
    store.transaction((tx) => tx.issueLink({ id: randomUUID(), tokenDigest, now }));
    for (let index = 1; index < 100; index++) {
      store.transaction((tx) =>
        tx.issueLink({ id: randomUUID(), tokenDigest: randomBytes(32).toString("hex"), now }),
      );
    }
    const agentId = randomUUID();
    const sample = leaf(dir, agentId);
    // Test-only rows stress the response and capacity boundaries without issuing 1,000 certificates.
    const db = new DatabaseSync(join(dir, "state.sqlite"));
    db.exec("BEGIN IMMEDIATE");
    const insert = db.prepare(
      "INSERT INTO agents (id, spki_sha256, certificate_pem, created_at) VALUES (?, ?, ?, ?)",
    );
    for (let index = 0; index < 1000; index++) {
      insert.run(randomUUID(), sample.spkiSha256, sample.certificatePem, now);
    }
    db.exec("COMMIT");
    db.close();
    const full = store.transaction((tx) => tx.registrySnapshot(now));
    expect(full.links).toHaveLength(100);
    expect(full.agents).toHaveLength(1000);
    expect(Buffer.byteLength(JSON.stringify(full))).toBeLessThan(128 * 1024);
    expect(
      store.transaction((tx) =>
        tx.consumeLink(
          {
            tokenDigest,
            agentId,
            spkiSha256: sample.spkiSha256,
            certificatePem: sample.certificatePem,
            issuerCertificatePem: ca.issuerCertificatePem,
            expiresAt: now + 60000,
          },
          now,
        ),
      ),
    ).toBe("capacity");
    expect(store.transaction((tx) => tx.canEnroll(tokenDigest, now))).toBe(true);
    store.close();
  });
});

test("racing consume processes leave one assignment and spend one link", async () => {
  const dir = mkdtempSync(join(tmpdir(), "race-"));
  const children: ReturnType<typeof spawn>[] = [];
  try {
    const setup = openStore({ role: "gateway", stateDir: dir, create: true });
    setup.transaction((tx) => tx.initializeRegistry(issuer(dir)));
    const gate = join(dir, "gate");
    const consumeGate = join(dir, "consume-gate");
    const tokenDigest = randomBytes(32).toString("hex");
    const now = Date.now();
    setup.transaction((tx) => tx.issueLink({ id: randomUUID(), tokenDigest, now }));
    setup.close();
    const ids = [randomUUID(), randomUUID()];
    for (const id of ids) {
      leaf(dir, id);
      copyFileSync(join(dir, "leaf.crt"), join(dir, `${id}.crt`));
    }
    const launch = (
      id: string,
    ): { ready: Promise<void>; checked: Promise<void>; done: Promise<number> } => {
      let markReady: (() => void) | undefined;
      let rejectReady: ((error: Error) => void) | undefined;
      let markChecked: (() => void) | undefined;
      let rejectChecked: ((error: Error) => void) | undefined;
      const ready = new Promise<void>((resolve, reject) => {
        markReady = resolve;
        rejectReady = reject;
      });
      const checked = new Promise<void>((resolve, reject) => {
        markChecked = resolve;
        rejectChecked = reject;
      });
      const done = new Promise<number>((resolve, reject) => {
        const child = spawn(
          process.execPath,
          [
            new URL("./registry-race-child.ts", import.meta.url).pathname,
            dir,
            gate,
            consumeGate,
            id,
            tokenDigest,
            String(now),
          ],
          { stdio: ["ignore", "pipe", "ignore"], env: {} },
        );
        children.push(child);
        let announced = false;
        let inspected = false;
        let timedOut = false;
        const timer = setTimeout(() => {
          timedOut = true;
          child.kill("SIGKILL");
        }, 12000);
        child.stdout.setEncoding("utf8");
        child.stdout.on("data", (value: string) => {
          if (value === "ready" && !announced) {
            announced = true;
            markReady?.();
          } else if (value === "checked" && announced && !inspected) {
            inspected = true;
            markChecked?.();
          } else {
            rejectReady?.(new Error("Unexpected child output"));
            rejectChecked?.(new Error("Unexpected child output"));
            child.kill("SIGKILL");
          }
        });
        child.once("close", (code: number | null) => {
          clearTimeout(timer);
          if (!announced) rejectReady?.(new Error("Race child failed before ready"));
          if (!inspected) rejectChecked?.(new Error("Race child failed before check"));
          if (timedOut || code === null) reject(new Error("Race child did not finish"));
          else resolve(code);
        });
        child.once("error", (error) => {
          clearTimeout(timer);
          rejectReady?.(error);
          rejectChecked?.(error);
          reject(error);
        });
      });
      return { ready, checked, done };
    };
    const first = launch(ids[0]);
    await first.ready;
    const second = launch(ids[1]);
    await second.ready;
    writeFileSync(gate, "ready");
    await Promise.all([first.checked, second.checked]);
    writeFileSync(consumeGate, "ready");
    expect((await Promise.all([first.done, second.done])).sort((a, b) => a - b)).toEqual([0, 20]);
    const reopened = openStore({ role: "gateway", stateDir: dir });
    expect(reopened.transaction((tx) => tx.registrySnapshot(now).links)).toHaveLength(0);
    expect(reopened.transaction((tx) => tx.canEnroll(tokenDigest, now))).toBe(false);
    const agents = reopened.transaction((tx) => tx.registrySnapshot(now).agents);
    expect(agents).toHaveLength(1);
    expect(ids).toContain(agents[0]?.id);
    reopened.close();
  } finally {
    for (const child of children) child.kill("SIGKILL");
    rmSync(dir, { recursive: true, force: true });
  }
}, 20000);

test("binding failures roll back without consuming the invitation", () => {
  fixture("gateway", (dir) => {
    const ca = issuer(dir);
    const store = openStore({ role: "gateway", stateDir: dir });
    store.transaction((tx) => tx.initializeRegistry(ca));
    const tokenDigest = randomBytes(32).toString("hex");
    const agentId = randomUUID();
    const identity = leaf(dir, agentId);
    const now = Date.now();
    store.transaction((tx) => tx.issueLink({ id: randomUUID(), tokenDigest, now }));
    expect(() =>
      store.transaction((tx) =>
        tx.consumeLink(
          {
            tokenDigest,
            agentId,
            spkiSha256: randomBytes(32).toString("hex"),
            certificatePem: identity.certificatePem,
            issuerCertificatePem: ca.issuerCertificatePem,
            expiresAt: now + 60000,
          },
          now,
        ),
      ),
    ).toThrow();
    store.close();
    const reopened = openStore({ role: "gateway", stateDir: dir });
    expect(reopened.transaction((tx) => tx.canEnroll(tokenDigest, now))).toBe(true);
    expect(reopened.transaction((tx) => tx.registrySnapshot(now).agents)).toEqual([]);
    expect(
      reopened.transaction((tx) =>
        tx.consumeLink(
          {
            tokenDigest,
            agentId,
            spkiSha256: identity.spkiSha256,
            certificatePem: identity.certificatePem,
            issuerCertificatePem: ca.issuerCertificatePem,
            expiresAt: now + 60000,
          },
          now,
        ),
      ),
    ).toBe("registered");
    reopened.close();
  });
});

test("expired prepared certificate is denied without spending a live invitation", () => {
  fixture("gateway", (dir) => {
    const ca = issuer(dir);
    const store = openStore({ role: "gateway", stateDir: dir });
    store.transaction((tx) => tx.initializeRegistry(ca));
    const tokenDigest = randomBytes(32).toString("hex");
    const agentId = randomUUID();
    const identity = leaf(dir, agentId);
    const now = Date.now();
    store.transaction((tx) => tx.issueLink({ id: randomUUID(), tokenDigest, now }));
    const input = {
      tokenDigest,
      agentId,
      spkiSha256: identity.spkiSha256,
      certificatePem: identity.certificatePem,
      issuerCertificatePem: ca.issuerCertificatePem,
      expiresAt: now,
    };
    expect(store.transaction((tx) => tx.consumeLink(input, now))).toBe("denied");
    store.close();
    const reopened = openStore({ role: "gateway", stateDir: dir });
    expect(reopened.transaction((tx) => tx.canEnroll(tokenDigest, now))).toBe(true);
    expect(reopened.transaction((tx) => tx.registrySnapshot(now).agents)).toEqual([]);
    expect(
      reopened.transaction((tx) => tx.consumeLink({ ...input, expiresAt: now + 60000 }, now)),
    ).toBe("registered");
    reopened.close();
  });
});

test("expired invitations disappear and remain unusable after pruning", () => {
  fixture("gateway", (dir) => {
    const store = openStore({ role: "gateway", stateDir: dir });
    store.transaction((tx) => tx.initializeRegistry(issuer(dir)));
    store.transaction((tx) => tx.setDefaultTtl(1));
    const oldDigest = randomBytes(32).toString("hex");
    store.transaction((tx) =>
      tx.issueLink({ id: randomUUID(), tokenDigest: oldDigest, now: 1000 }),
    );
    expect(store.transaction((tx) => tx.canEnroll(oldDigest, 61000))).toBe(false);
    expect(store.transaction((tx) => tx.registrySnapshot(61000).links)).toEqual([]);
    store.transaction((tx) =>
      tx.issueLink({ id: randomUUID(), tokenDigest: randomBytes(32).toString("hex"), now: 61000 }),
    );
    expect(store.transaction((tx) => tx.canEnroll(oldDigest, 61000))).toBe(false);
    store.close();
  });
});
