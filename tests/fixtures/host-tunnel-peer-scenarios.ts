import { expect, test } from "vite-plus/test";
import { hostTlsMaterial as tlsMaterial } from "./host-tunnel-tls.ts";
import { syntheticHostCredential } from "./host-tunnel-identity.ts";
import { independentPeer } from "./host-tunnel-peer.ts";
import { hostKit, proxySecret, ready } from "./host-tunnel-scenarios.ts";
import { until } from "./host-tunnel-process.ts";

export function registerHostPeerAcceptance(bundle?: string): void {
  const kind = bundle ? "isolated bundle" : "source";
  {
    test(`actual ${kind} CLI preserves TLS, signed authority, proxy headers and fresh reconnect`, async () => {
      const identity = await syntheticHostCredential();
      const material = tlsMaterial();
      const peer = await independentPeer(material, identity.certificatePem, proxySecret);
      const kit = hostKit(identity, peer.port, material.ca);
      try {
        const host = kit.launch("cli", kind === "source" ? undefined : bundle);
        const first = await peer.initialized(0);
        await ready(host);
        await until(
          () => first.replies.some((reply) => reply.id === "heartbeat" && reply.result === null),
          "standard ping",
        );
        peer.disconnect();
        const second = await peer.initialized(1);
        await ready(host, 2);
        expect(first.nonce === second.nonce).toBe(false);
        peer.disable();
        await until(() => host.output().includes("paused reason=access-revoked"), "disable pause");
        await host.stop(kind === "source" ? "SIGINT" : "SIGTERM");
        expect(await host.done).toEqual({ code: 0, signal: null });
        expect(host.output()).toContain("tunnel stopped");
        expect(peer.errors).toEqual([]);
      } finally {
        await kit.close();
        await peer.close();
      }
    }, 15000);
  }

  for (const status of [302, 403, 503]) {
    test(`actual CLI classifies independent HTTP ${status} without following redirects`, async () => {
      const identity = await syntheticHostCredential();
      const material = tlsMaterial();
      const peer = await independentPeer(material, identity.certificatePem, proxySecret);
      peer.mode.response = status;
      const kit = hostKit(identity, peer.port, material.ca);
      try {
        const host = kit.launch("cli", bundle);
        const expected =
          status === 503 ? "retrying reason=overload" : "paused reason=authentication";
        await until(() => host.output().includes(expected), expected);
        if (status === 503) {
          peer.mode.response = 101;
          await peer.initialized(0);
        } else expect(peer.connections).toHaveLength(0);
        await host.stop();
        expect(await host.done).toEqual({ code: 0, signal: null });
        expect(peer.errors).toEqual([]);
      } finally {
        await kit.close();
        await peer.close();
      }
    }, 12000);
  }

  test("actual CLI refuses untrusted TLS before sending signed headers", async () => {
    const identity = await syntheticHostCredential();
    const material = tlsMaterial();
    const peer = await independentPeer(material, identity.certificatePem, proxySecret);
    const kit = hostKit(identity, peer.port, tlsMaterial().ca);
    try {
      const host = kit.launch("cli", bundle);
      await until(() => host.output().includes("paused reason=trust"), "TLS trust refusal");
      expect(peer.connections).toHaveLength(0);
      expect(peer.errors).toEqual([]);
    } finally {
      await kit.close();
      await peer.close();
    }
  }, 10000);

  test("actual CLI rejects trusted certificate for a different hostname", async () => {
    const identity = await syntheticHostCredential();
    const material = tlsMaterial("wrong.example.test");
    const peer = await independentPeer(material, identity.certificatePem, proxySecret);
    const kit = hostKit(identity, peer.port, material.ca);
    try {
      const host = kit.launch("cli", bundle);
      await until(() => host.output().includes("paused reason=trust"), "hostname refusal");
      expect(peer.connections).toHaveLength(0);
      expect(peer.errors).toEqual([]);
    } finally {
      await kit.close();
      await peer.close();
    }
  }, 10000);

  test("actual CLI bounds unanswered upgrade by one five-second dial deadline", async () => {
    const identity = await syntheticHostCredential();
    const material = tlsMaterial();
    const peer = await independentPeer(material, identity.certificatePem, proxySecret);
    peer.mode.response = 0;
    const kit = hostKit(identity, peer.port, material.ca);
    try {
      const host = kit.launch("cli", bundle);
      await until(() => host.output().includes("tunnel connecting"), "dial started");
      const started = performance.now();
      await until(
        () => host.output().includes("retrying reason=dial-timeout"),
        "total dial timeout",
        5500,
      );
      expect(performance.now() - started).toBeGreaterThan(4500);
      expect(performance.now() - started).toBeLessThan(5500);
      expect(host.output().match(/tunnel connecting/g)).toHaveLength(1);
      await host.stop("SIGINT");
      expect(await host.done).toEqual({ code: 0, signal: null });
      expect(peer.connections).toHaveLength(0);
      expect(peer.errors).toEqual([]);
    } finally {
      await kit.close();
      await peer.close();
    }
  }, 10000);

  test("actual CLI loses readiness within 30 seconds despite continuing control pongs", async () => {
    const identity = await syntheticHostCredential();
    const material = tlsMaterial();
    const peer = await independentPeer(material, identity.certificatePem, proxySecret);
    peer.mode.controlsOnly = true;
    const kit = hostKit(identity, peer.port, material.ca);
    try {
      const host = kit.launch("cli", bundle);
      const connection = await peer.initialized(0);
      await ready(host);
      const started = performance.now();
      await until(
        () => host.output().includes("retrying reason=heartbeat-timeout"),
        "AHP heartbeat watchdog",
        30500,
      );
      expect(performance.now() - started).toBeGreaterThan(29000);
      await until(() => connection.closed !== undefined, "expired ready socket closed", 2000);
      expect(performance.now() - started).toBeLessThan(32500);
      await host.stop();
      expect(await host.done).toEqual({ code: 0, signal: null });
      expect(peer.errors).toEqual([]);
    } finally {
      await kit.close();
      await peer.close();
    }
  }, 38000);

  test("actual CLI locally expires a live credential without a gateway close frame", async () => {
    const { expiringHostCredential } = await import("./host-tunnel-identity.ts");
    const identity = await expiringHostCredential(4500);
    const material = tlsMaterial();
    const peer = await independentPeer(material, identity.certificatePem, proxySecret);
    const kit = hostKit(identity, peer.port, material.ca);
    try {
      const host = kit.launch("cli", bundle);
      const connection = await peer.initialized(0);
      await ready(host);
      await until(
        () => host.output().includes("paused reason=credentials"),
        "local credential expiry",
        6000,
      );
      expect(Date.now()).toBeGreaterThanOrEqual(identity.expiresAt);
      await until(() => connection.closed !== undefined, "expiry forced close", 2000);
      expect(connection.closed).toBe(4003);
      expect(Date.now() - identity.expiresAt).toBeLessThan(2500);
      expect(peer.connections).toHaveLength(1);
      expect(peer.errors).toEqual([]);
    } finally {
      await kit.close();
      await peer.close();
    }
  }, 10000);

  for (const failure of ["malformed", "binary", "batch", "oversized"] as const) {
    test(`actual CLI bounds independent ${failure} protocol traffic`, async () => {
      const identity = await syntheticHostCredential();
      const material = tlsMaterial();
      const peer = await independentPeer(material, identity.certificatePem, proxySecret);
      const kit = hostKit(identity, peer.port, material.ca);
      try {
        const host = kit.launch("cli", bundle);
        const connection = await peer.initialized(0);
        await ready(host);
        const started = performance.now();
        if (failure === "malformed") connection.socket.send("{");
        if (failure === "binary") connection.socket.send(Buffer.from("{}"));
        if (failure === "batch") connection.socket.send("[]");
        if (failure === "oversized") connection.socket.send("x".repeat(1048577));
        await until(() => host.output().includes("paused reason=protocol"), "Protocol pause", 2500);
        await until(() => connection.closed !== undefined, "Protocol socket cleanup", 2500);
        expect(performance.now() - started).toBeLessThan(5000);
        expect(peer.connections).toHaveLength(1);
        await host.stop();
        expect(await host.done).toEqual({ code: 0, signal: null });
        expect(peer.errors).toEqual([]);
      } finally {
        await kit.close();
        await peer.close();
      }
    }, 10000);
  }

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    test(`actual CLI ${signal} settles an initializing connection`, async () => {
      const identity = await syntheticHostCredential();
      const material = tlsMaterial();
      const peer = await independentPeer(material, identity.certificatePem, proxySecret);
      peer.mode.initialize = false;
      const kit = hostKit(identity, peer.port, material.ca);
      try {
        const host = kit.launch("cli", bundle);
        await until(() => host.output().includes("tunnel initializing"), "initializing");
        const started = performance.now();
        await host.stop(signal);
        expect(performance.now() - started).toBeLessThan(5000);
        expect(await host.done).toEqual({ code: 0, signal: null });
        expect(host.output()).not.toContain("tunnel ready");
        expect(host.output()).toContain("tunnel stopped");
        expect(peer.connections).toHaveLength(1);
        expect(peer.errors).toEqual([]);
      } finally {
        await kit.close();
        await peer.close();
      }
    }, 10000);
  }
}
