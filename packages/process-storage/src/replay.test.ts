import { createHash, randomBytes, randomUUID, X509Certificate } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vite-plus/test";
import { inspectStore, openStore } from "./index.ts";

function certificateFixture(
  dir: string,
  agentId: string,
): {
  issuer: { privateKeyPem: string; issuerCertificatePem: string };
  certificatePem: string;
  spkiSha256: string;
  fingerprint: string;
} {
  const run = (args: string[]): void => {
    if (spawnSync("openssl", args, { timeout: 5000, stdio: "ignore" }).status !== 0)
      throw new Error("Certificate fixture unavailable");
  };
  const issuerKey = join(dir, "issuer.key");
  const issuerCert = join(dir, "issuer.crt");
  const leafKey = join(dir, "leaf.key");
  const leafCsr = join(dir, "leaf.csr");
  const leafCert = join(dir, "leaf.crt");
  const extension = join(dir, "leaf.ext");
  run([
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
    issuerKey,
    "-out",
    issuerCert,
  ]);
  writeFileSync(
    extension,
    `basicConstraints=CA:FALSE\nkeyUsage=digitalSignature\nextendedKeyUsage=clientAuth\nsubjectAltName=URI:urn:agent-gateway:agent:${agentId}\n`,
  );
  run([
    "req",
    "-new",
    "-newkey",
    "ec",
    "-pkeyopt",
    "ec_paramgen_curve:prime256v1",
    "-nodes",
    "-subj",
    `/CN=${agentId}`,
    "-keyout",
    leafKey,
    "-out",
    leafCsr,
  ]);
  run([
    "x509",
    "-req",
    "-in",
    leafCsr,
    "-CA",
    issuerCert,
    "-CAkey",
    issuerKey,
    "-set_serial",
    "1",
    "-days",
    "1",
    "-extfile",
    extension,
    "-out",
    leafCert,
  ]);
  const certificatePem = readFileSync(leafCert, "utf8");
  const cert = new X509Certificate(certificatePem);
  return {
    issuer: {
      privateKeyPem: readFileSync(issuerKey, "utf8"),
      issuerCertificatePem: readFileSync(issuerCert, "utf8"),
    },
    certificatePem,
    spkiSha256: createHash("sha256")
      .update(cert.publicKey.export({ type: "spki", format: "der" }))
      .digest("hex"),
    fingerprint: createHash("sha256").update(cert.raw).digest("hex"),
  };
}
function prepareAgent(dir: string): { agentId: string; fingerprint: string; now: number } {
  const agentId = randomUUID();
  const cert = certificateFixture(dir, agentId);
  const now = Date.now();
  const tokenDigest = randomBytes(32).toString("hex");
  const store = openStore({ role: "gateway", stateDir: dir, create: true });
  store.transaction((tx) => tx.initializeRegistry(cert.issuer));
  store.transaction((tx) => tx.issueLink({ id: randomUUID(), tokenDigest, now }));
  expect(
    store.transaction((tx) =>
      tx.consumeLink(
        {
          tokenDigest,
          agentId,
          spkiSha256: cert.spkiSha256,
          certificatePem: cert.certificatePem,
          issuerCertificatePem: cert.issuer.issuerCertificatePem,
          expiresAt: now + 60000,
        },
        now,
      ),
    ),
  ).toBe("registered");
  store.close();
  return { agentId, fingerprint: cert.fingerprint, now };
}
function stateHashes(dir: string): Map<string, string> {
  return new Map(
    readdirSync(dir)
      .filter((name) => name.startsWith("state.sqlite"))
      .map((name) => [
        name,
        createHash("sha256")
          .update(readFileSync(join(dir, name)))
          .digest("hex"),
      ]),
  );
}
function makeLegacyV2(dir: string): void {
  const old = new DatabaseSync(join(dir, "state.sqlite"));
  old.exec(
    "BEGIN IMMEDIATE; DROP INDEX agent_nonces_expiry; DROP TABLE agent_nonces; DROP INDEX agents_certificate_fingerprint; ALTER TABLE agents DROP COLUMN certificate_fingerprint; UPDATE storage_metadata SET schema_version=2; PRAGMA user_version=2; COMMIT",
  );
  old.close();
}

test("gateway v2 migrates atomically to indexed v3 and admits a nonce after commit", () => {
  const dir = mkdtempSync(join(tmpdir(), "replay-"));
  try {
    const agentId = randomUUID();
    const cert = certificateFixture(dir, agentId);
    const store = openStore({ role: "gateway", stateDir: dir, create: true });
    store.transaction((tx) => tx.initializeRegistry(cert.issuer));
    const now = Date.now();
    const tokenDigest = randomBytes(32).toString("hex");
    store.transaction((tx) => tx.issueLink({ id: randomUUID(), tokenDigest, now }));
    expect(
      store.transaction((tx) =>
        tx.consumeLink(
          {
            tokenDigest,
            agentId,
            spkiSha256: cert.spkiSha256,
            certificatePem: cert.certificatePem,
            issuerCertificatePem: cert.issuer.issuerCertificatePem,
            expiresAt: now + 60000,
          },
          now,
        ),
      ),
    ).toBe("registered");
    store.close();
    makeLegacyV2(dir);
    const before = stateHashes(dir);
    expect(inspectStore({ role: "gateway", stateDir: dir }).schemaVersion).toBe(2);
    expect(stateHashes(dir)).toEqual(before);
    const migrated = openStore({ role: "gateway", stateDir: dir });
    expect(migrated.metadata.schemaVersion).toBe(3);
    expect(migrated.transaction((tx) => tx.readAgentCredential(cert.fingerprint))).toEqual({
      agentId,
      certificatePem: cert.certificatePem,
      spkiSha256: cert.spkiSha256,
      disabled: false,
    });
    expect(migrated.transaction((tx) => tx.readAgentCredential(cert.spkiSha256))).toBeNull();
    const nonce = randomBytes(32).toString("base64url");
    const input = { agentId, fingerprint: cert.fingerprint, nonce, expiresAt: now + 30000, now };
    expect(migrated.transaction((tx) => tx.admitAgentNonce(input))).toBe(true);
    expect(migrated.transaction((tx) => tx.admitAgentNonce(input))).toBe(false);
    expect(
      migrated.transaction((tx) =>
        tx.admitAgentNonce({
          ...input,
          nonce: randomBytes(32).toString("base64url"),
          expiresAt: now + 360001,
        }),
      ),
    ).toBe(false);
    migrated.close();
    expect(inspectStore({ role: "gateway", stateDir: dir }).schemaVersion).toBe(3);
    const reopened = openStore({ role: "gateway", stateDir: dir });
    expect(reopened.transaction((tx) => tx.admitAgentNonce(input))).toBe(false);
    reopened.transaction((tx) => tx.setAgentDisabled(agentId, true));
    expect(reopened.transaction((tx) => tx.readAgentCredential(cert.fingerprint)?.disabled)).toBe(
      true,
    );
    expect(
      reopened.transaction((tx) =>
        tx.admitAgentNonce({ ...input, nonce: randomBytes(32).toString("base64url") }),
      ),
    ).toBe(false);
    reopened.transaction((tx) => tx.setAgentDisabled(agentId, false));
    expect(
      reopened.transaction((tx) =>
        tx.admitAgentNonce({ ...input, nonce: randomBytes(32).toString("base64url") }),
      ),
    ).toBe(true);
    reopened.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("interrupted v2 to v3 migration recovers complete v2 or v3", () => {
  for (const stage of ["before", "after", "ack"] as const) {
    const dir = mkdtempSync(join(tmpdir(), "replay-"));
    try {
      const { fingerprint } = prepareAgent(dir);
      makeLegacyV2(dir);
      const initial = inspectStore({ role: "gateway", stateDir: dir });
      const child = spawnSync(
        process.execPath,
        [new URL("./replay-migration-child.ts", import.meta.url).pathname, dir, stage],
        { timeout: 5000, encoding: "utf8", maxBuffer: 128, env: {} },
      );
      expect(child.signal).toBe("SIGKILL");
      expect(child.stdout).toBe(stage === "ack" ? "ack" : "");
      const recovered = inspectStore({ role: "gateway", stateDir: dir });
      expect(recovered.schemaVersion).toBe(stage === "before" ? 2 : 3);
      expect(recovered.identity).toBe(initial.identity);
      const store = openStore({ role: "gateway", stateDir: dir });
      expect(store.metadata.schemaVersion).toBe(3);
      expect(store.transaction((tx) => tx.readAgentCredential(fingerprint))).not.toBeNull();
      store.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}, 20000);

test("foreign v3 replay schema fails preflight", () => {
  const dir = mkdtempSync(join(tmpdir(), "replay-"));
  try {
    const store = openStore({ role: "gateway", stateDir: dir, create: true });
    store.transaction((tx) => tx.initializeRegistry(certificateFixture(dir, randomUUID()).issuer));
    store.close();
    const upgraded = openStore({ role: "gateway", stateDir: dir });
    upgraded.close();
    const db = new DatabaseSync(join(dir, "state.sqlite"));
    db.exec("DROP TABLE agent_nonces");
    db.close();
    const before = stateHashes(dir);
    expect(() => inspectStore({ role: "gateway", stateDir: dir })).toThrow();
    expect(stateHashes(dir)).toEqual(before);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("nonce capacity retains live rows and prunes only safely expired rows", () => {
  const dir = mkdtempSync(join(tmpdir(), "replay-"));
  try {
    const { agentId, fingerprint, now } = prepareAgent(dir);
    const db = new DatabaseSync(join(dir, "state.sqlite"));
    db.exec("BEGIN IMMEDIATE");
    const insert = db.prepare("INSERT INTO agent_nonces VALUES (?, ?, ?)");
    for (let i = 0; i < 10000; i += 1) {
      const bytes = Buffer.alloc(32);
      bytes.writeUInt32BE(i);
      insert.run(fingerprint, bytes.toString("base64url"), now + 30000);
    }
    db.exec("COMMIT");
    db.close();
    const store = openStore({ role: "gateway", stateDir: dir });
    const input = {
      agentId,
      fingerprint,
      nonce: randomBytes(32).toString("base64url"),
      expiresAt: now + 30001,
      now,
    };
    expect(store.transaction((tx) => tx.admitAgentNonce(input))).toBe(false);
    expect(store.transaction((tx) => tx.admitAgentNonce({ ...input, now: now + 30000 }))).toBe(
      false,
    );
    expect(store.transaction((tx) => tx.admitAgentNonce({ ...input, now: now + 30001 }))).toBe(
      true,
    );
    store.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 20000);

test("replay operations reject other storage roles", () => {
  for (const role of ["agent-host", "telegram"] as const) {
    const dir = mkdtempSync(join(tmpdir(), "replay-"));
    try {
      const store = openStore({ role, stateDir: dir, create: true });
      expect(() => store.transaction((tx) => tx.readAgentCredential("0".repeat(64)))).toThrow();
      store.close();
      expect(inspectStore({ role, stateDir: dir }).schemaVersion).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test("nonce admission crash boundaries recover only committed rows", () => {
  for (const stage of ["before", "after", "ack"] as const) {
    const dir = mkdtempSync(join(tmpdir(), "replay-"));
    try {
      const { agentId, fingerprint, now } = prepareAgent(dir);
      const nonce = randomBytes(32).toString("base64url");
      const child = spawnSync(
        process.execPath,
        [
          new URL("./replay-crash-child.ts", import.meta.url).pathname,
          dir,
          stage,
          agentId,
          fingerprint,
          nonce,
          String(now),
          String(now + 30000),
        ],
        { timeout: 5000, encoding: "utf8", maxBuffer: 128, env: {} },
      );
      expect(child.signal).toBe("SIGKILL");
      expect(child.stdout).toBe(stage === "ack" ? "ack" : "");
      const store = openStore({ role: "gateway", stateDir: dir });
      const input = { agentId, fingerprint, nonce, now, expiresAt: now + 30000 };
      expect(store.transaction((tx) => tx.admitAgentNonce(input))).toBe(stage === "before");
      store.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}, 20000);

test("nonce admission WAL failures withhold the result and retire the real store", () => {
  const root = mkdtempSync(join(tmpdir(), "replay-fault-"));
  try {
    const interposer = new URL("../../../tests/fixtures/process-storage-eio.c", import.meta.url)
      .pathname;
    const preload = join(root, "wal-eio.so");
    const compiled = spawnSync(
      "cc",
      ["-shared", "-fPIC", "-Wall", "-Wextra", "-Werror", "-o", preload, interposer, "-ldl"],
      { encoding: "utf8", timeout: 5000 },
    );
    expect(compiled.status).toBe(0);
    for (const mode of ["write", "sync"] as const) {
      for (const control of [true, false]) {
        const dir = join(root, `${mode}-${control ? "control" : "fault"}`);
        mkdirSync(dir, { mode: 0o700 });
        const { agentId, fingerprint, now } = prepareAgent(dir);
        const baselineNonce = randomBytes(32).toString("base64url");
        const attemptNonce = randomBytes(32).toString("base64url");
        const baseline = openStore({ role: "gateway", stateDir: dir });
        expect(
          baseline.transaction((tx) =>
            tx.admitAgentNonce({
              agentId,
              fingerprint,
              nonce: baselineNonce,
              now,
              expiresAt: now + 30000,
            }),
          ),
        ).toBe(true);
        baseline.close();
        const reportPath = join(dir, "fault-report.json");
        const result = spawnSync(
          process.execPath,
          [
            new URL("./replay-fault-child.ts", import.meta.url).pathname,
            dir,
            reportPath,
            agentId,
            fingerprint,
            attemptNonce,
            String(now),
          ],
          {
            env: {
              LD_PRELOAD: preload,
              STORAGE_FAULT: control ? "control" : mode,
              STORAGE_TARGET: join(dir, "state.sqlite-wal"),
              STORAGE_ARM: join(dir, "fault.arm"),
            },
            stdio: ["ignore", "pipe", "pipe", "pipe", "pipe"],
            encoding: "utf8",
            timeout: 10000,
            maxBuffer: 4096,
          },
        );
        expect(result.status).toBe(0);
        expect(result.stdout).toBe("");
        expect(result.output[3]).toBe("");
        expect(result.output[4]).toMatch(
          new RegExp(
            `${control ? "CONTROL" : "EIO"} ${mode === "write" ? "(write|pwrite|pwrite64)" : "(fsync|fdatasync)"}`,
          ),
        );
        const report: unknown = JSON.parse(readFileSync(reportPath, "utf8"));
        expect(report).toEqual({
          admittedInCallback: true,
          returned: control,
          result: control ? true : null,
          code: control ? null : expect.any(Number),
          retired: !control,
        });
        expect(inspectStore({ role: "gateway", stateDir: dir }).schemaVersion).toBe(3);
        const reopened = openStore({ role: "gateway", stateDir: dir });
        expect(reopened.transaction((tx) => tx.readAgentCredential(fingerprint)?.agentId)).toBe(
          agentId,
        );
        reopened.close();
        const db = new DatabaseSync(join(dir, "state.sqlite"), { readOnly: true });
        try {
          const count = (nonce: string): unknown =>
            db
              .prepare("SELECT count(*) AS n FROM agent_nonces WHERE fingerprint=? AND nonce=?")
              .get(fingerprint, nonce)?.n;
          expect(count(baselineNonce)).toBe(1);
          const admitted = count(attemptNonce);
          if (control) expect(admitted).toBe(1);
          else expect([0, 1]).toContain(admitted);
          expect(db.prepare("SELECT count(*) AS n FROM agent_nonces").get()?.n).toBe(
            admitted === 1 ? 2 : 1,
          );
        } finally {
          db.close();
        }
      }
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 60000);

test("concurrent processes admit the same nonce at most once", async () => {
  const dir = mkdtempSync(join(tmpdir(), "replay-"));
  try {
    const { agentId, fingerprint, now } = prepareAgent(dir);
    const nonce = randomBytes(32).toString("base64url");
    const run = (): Promise<string> =>
      new Promise((resolve, reject) => {
        const child = spawn(
          process.execPath,
          [
            new URL("./replay-race-child.ts", import.meta.url).pathname,
            dir,
            agentId,
            fingerprint,
            nonce,
            String(now),
            String(now + 30000),
          ],
          { env: {}, stdio: ["ignore", "pipe", "ignore"] },
        );
        let output = "";
        const deadline = setTimeout(() => child.kill("SIGKILL"), 5000);
        child.stdout.setEncoding("utf8");
        child.stdout.on("data", (value: string) => {
          output += value;
        });
        child.once("error", (error) => {
          clearTimeout(deadline);
          reject(error);
        });
        child.once("close", () => {
          clearTimeout(deadline);
          resolve(output);
        });
      });
    const results = await Promise.all([run(), run()]);
    expect(results.filter((value) => value === "1")).toHaveLength(1);
    const store = openStore({ role: "gateway", stateDir: dir });
    expect(
      store.transaction((tx) =>
        tx.admitAgentNonce({ agentId, fingerprint, nonce, now, expiresAt: now + 30000 }),
      ),
    ).toBe(false);
    store.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 20000);
