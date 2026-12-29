import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve, isAbsolute, basename } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { test } from "vite-plus/test";
import { launchHostFixture, record, until, within } from "./host-tunnel-process.ts";
import type { FixtureProcess } from "./host-tunnel-process.ts";
import { saveHostCredential } from "./host-tunnel-identity.ts";
import type { HostCredential } from "./host-tunnel-identity.ts";

export const proxySecret = "synthetic-host-tunnel-proxy-secret";
export type HostKit = {
  stateDir: string;
  launch(
    kind: "owned" | "cli",
    entry?: string,
    environment?: Record<string, string>,
    args?: string[],
    imports?: string[],
  ): FixtureProcess;
  lose(child: FixtureProcess): Promise<void>;
  close(): Promise<void>;
};
export function hostKit(identity: HostCredential, port: number, ca: Buffer): HostKit {
  const directory = mkdtempSync(join(tmpdir(), "host-tunnel-"));
  const stateDir = join(directory, "state");
  const children: FixtureProcess[] = [];
  const lost = new Set<FixtureProcess>();
  const caFile = join(directory, "ca.pem");
  const config = join(directory, "config.json");
  const preload = join(directory, "redirect.ts");
  saveHostCredential(stateDir, identity);
  writeFileSync(caFile, ca, { mode: 0o600 });
  copyFileSync(resolve("tests/fixtures/host-tunnel-redirect.ts"), preload);
  writeFileSync(
    config,
    JSON.stringify({
      gateway: {
        origin: "https://agent.example.test",
        httpHeaders: {
          "CF-Access-Client-Secret": "${SYNTHETIC_PROXY_SECRET}",
        },
      },
    }),
    { mode: 0o600 },
  );
  return {
    stateDir,
    launch(kind, entry, environment = {}, args, imports = []) {
      let selected =
        entry ??
        resolve(
          kind === "owned" ? "tests/fixtures/host-tunnel-owned.ts" : "apps/agent-host/src/index.ts",
        );
      if (entry) {
        assert.ok(isAbsolute(entry), "Absolute Host artifact required");
        selected = join(directory, basename(entry));
        copyFileSync(entry, selected);
      }
      const process = launchHostFixture(
        selected,
        args ?? (kind === "owned" ? [stateDir] : ["tunnel", "--state-dir", stateDir]),
        {
          NODE_EXTRA_CA_CERTS: caFile,
          HOST_TUNNEL_FIXTURE_PORT: String(port),
          AGENT_HOST_CONFIG_FILE: config,
          SYNTHETIC_PROXY_SECRET: proxySecret,
          ...environment,
        },
        [pathToFileURL(preload).href, ...imports],
      );
      children.push(process);
      return process;
    },
    async lose(child) {
      assert.ok(children.includes(child));
      lost.add(child);
      await child.stop("SIGKILL");
      assert.deepEqual(await child.done, { code: null, signal: "SIGKILL" });
    },
    async close() {
      try {
        const results = await Promise.allSettled(children.map((child) => child.stop()));
        assert.ok(
          results.every((result) => result.status === "fulfilled"),
          "Every Host child reaped",
        );
        for (const child of children) {
          assert.deepEqual(
            await child.done,
            lost.has(child) ? { code: null, signal: "SIGKILL" } : { code: 0, signal: null },
            "Expected Host exit",
          );
          const output = child.output();
          for (const sensitive of [
            identity.agentId,
            identity.privateKeyPem,
            identity.certificatePem,
            proxySecret,
            "signature-input",
            "BEGIN PRIVATE KEY",
          ])
            assert.ok(!output.includes(sensitive), "Neutral bounded Host output");
          assert.ok(output.length < 32768, "Bounded Host output");
        }
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    },
  };
}
export type JobObservation = {
  jobId: string;
  starts: number;
  progress: number;
  completions: number;
  closes: number;
};
function observation(value: unknown): value is JobObservation {
  return (
    record(value) &&
    typeof value.jobId === "string" &&
    [value.starts, value.progress, value.completions, value.closes].every(
      (field) => typeof field === "number" && Number.isSafeInteger(field) && field >= 0,
    )
  );
}
export function job(child: FixtureProcess): JobObservation {
  const values = child.messages.filter(observation);
  const last = values.at(-1);
  assert.ok(last, "Independent job observation received");
  assert.ok(
    values.every((value) => value.jobId === last.jobId && value.starts === 1),
    "Stable identity, exactly one start throughout history",
  );
  assert.ok(
    values.every(
      (value, index) =>
        index === 0 || value.progress === values[index - 1].progress + (value.closes === 1 ? 0 : 1),
    ),
    "Monotonic observed work",
  );
  return last;
}
export async function progresses(child: FixtureProcess, label: string): Promise<void> {
  const before = job(child);
  assert.equal(before.completions, 0, `${label}: work is still live`);
  assert.equal(before.closes, 0, `${label}: owner is open`);
  await until(
    () => job(child).progress >= before.progress + 3,
    `${label}: live independent progress`,
    1500,
  );
  const after = job(child);
  assert.equal(after.jobId, before.jobId);
  assert.equal(after.starts, 1);
  assert.equal(after.completions, 0);
  assert.equal(after.closes, 0);
}
export async function ready(child: FixtureProcess, count = 1): Promise<void> {
  await until(
    () => (child.output().match(/^tunnel ready$/gm)?.length ?? 0) >= count,
    "Host initialized",
    6500,
  );
}
export type ContinuityHarness = {
  kit: HostKit;
  sever(): Promise<void>;
  stopGateway(): Promise<void>;
  startGateway(): Promise<void>;
  disableCurrent(): Promise<void>;
  authenticated(count: number): Promise<void>;
};
// Coordinator supplies the actual gateway process and committed admin mutation.
// This helper also runs against the independent peer, but that is not gateway evidence.
export async function hostContinuityScenario(
  harness: ContinuityHarness,
  hostBundle?: string,
  ownedBundle?: string,
): Promise<void> {
  const { kit } = harness;
  const owner = kit.launch("owned", ownedBundle);
  await ready(owner);
  await harness.authenticated(1);
  await progresses(owner, "connected");
  await harness.sever();
  await until(
    () => owner.output().includes("tunnel retrying reason=network"),
    "disconnect observed",
  );
  await progresses(owner, "socket disconnected");
  await ready(owner, 2);
  await harness.authenticated(2);
  await harness.stopGateway();
  await progresses(owner, "gateway stopped");
  await until(
    () => (owner.output().match(/tunnel retrying/g)?.length ?? 0) >= 2,
    "outage observed",
  );
  await progresses(owner, "gateway outage before restart");
  await harness.startGateway();
  await ready(owner, 3);
  await harness.authenticated(3);
  await progresses(owner, "gateway restarted");
  const replacement = kit.launch("cli", hostBundle);
  await ready(replacement);
  await harness.authenticated(4);
  await until(() => owner.output().includes("paused reason=superseded"), "prior owner superseded");
  await progresses(owner, "replacement is current");
  await harness.disableCurrent();
  await until(
    () => replacement.output().includes("paused reason=access-revoked"),
    "current replacement disabled",
  );
  await progresses(owner, "committed disable while prior job is live");
  const attempts = owner.output().match(/tunnel connecting/g)?.length;
  await until(() => job(owner).completions === 1, "one finite job completion", 15000);
  const completed = job(owner);
  assert.equal(completed.progress, 600);
  assert.equal(completed.starts, 1);
  assert.equal(completed.closes, 0);
  assert.equal(
    owner.output().match(/tunnel connecting/g)?.length,
    attempts,
    "Superseded owner never reconnects",
  );
  await owner.stop();
  assert.deepEqual(await owner.done, { code: 0, signal: null });
  assert.equal(job(owner).closes, 1);
  assert.equal(job(owner).completions, 1);
  await replacement.stop("SIGINT");
  assert.deepEqual(await replacement.done, { code: 0, signal: null });
}
export type GatewayHostHarness = ContinuityHarness & {
  // Resolves after the real gateway's standard AHP ping has reached the Host.
  pingObserved(): Promise<void>;
};
export type GatewayHostOptions = {
  hostBundle?: string;
  ownedBundle?: string;
  withGateway(run: (harness: GatewayHostHarness) => Promise<void>): Promise<void>;
};
// Registration hook for source/copy/accepted gateway runners. The caller must use
// its actual accepted entry in place; this module never replaces/copies the gateway.
export function registerHostTunnelAcceptance(options: GatewayHostOptions): void {
  test(
    "Host-owned live job survives real gateway disconnect, restart, replacement and committed disable",
    () =>
      options.withGateway((harness) =>
        hostContinuityScenario(harness, options.hostBundle, options.ownedBundle),
      ),
    45000,
  );
  const kind = options.hostBundle ? "isolated bundle" : "source";
  {
    test(
      `actual ${kind} Host CLI initializes and answers real gateway ping`,
      () =>
        options.withGateway(async (harness) => {
          const host = harness.kit.launch(
            "cli",
            kind === "source" ? undefined : options.hostBundle,
          );
          try {
            await ready(host);
            await harness.authenticated(1);
            await within(harness.pingObserved(), 25000, "real gateway standard ping");
            await harness.sever();
            await ready(host, 2);
            await harness.authenticated(2);
            await harness.disableCurrent();
            await until(
              () => host.output().includes("paused reason=access-revoked"),
              "CLI committed disable",
            );
          } finally {
            await host.stop(kind === "source" ? "SIGINT" : "SIGTERM");
          }
          assert.deepEqual(await host.done, { code: 0, signal: null });
        }),
      45000,
    );
  }
}
