import { createHash } from "node:crypto";
import { createGatewayServer } from "../../apps/gateway/src/serving.ts";
import { createIssuer } from "../../apps/gateway/src/enrollment-crypto.ts";
import type { RegistryStore, RegistryTransaction } from "../../apps/gateway/src/registry-store.ts";

const issuer = await createIssuer();
const nativeSign = crypto.subtle.sign.bind(crypto.subtle);
let holdSign = false;
let releaseSign: (() => void) | undefined;
Object.defineProperty(crypto.subtle, "sign", {
  value: async (
    algorithm: AlgorithmIdentifier,
    key: CryptoKey,
    data: BufferSource,
  ): Promise<ArrayBuffer> => {
    if (holdSign) {
      holdSign = false;
      await new Promise<void>((resolveSign) => {
        releaseSign = resolveSign;
        process.send?.({ type: "crypto-held" });
      });
    }
    return nativeSign(algorithm, key, data);
  },
});
let accessCurrent = true;
let storeUnavailable = false;
let link: { id: string; digest: string; expiresAt: number } | undefined;
let consumed = false;
let ttlMinutes = 15;
const agents: { id: string; createdAt: number; disabled: boolean; online: false }[] = [];
const store: RegistryStore = {
  transaction<T>(
    callback: (tx: RegistryTransaction) => T,
    ..._sync: T extends PromiseLike<unknown> ? [never] : []
  ): T {
    if (storeUnavailable) throw new Error("Synthetic storage unavailable");
    return callback({
      readIssuer: () => issuer,
      initializeRegistry: () => {},
      registrySnapshot: (now) => ({
        defaultTtlMinutes: ttlMinutes,
        links:
          link && !consumed && now < link.expiresAt
            ? [
                {
                  id: link.id,
                  createdAt: link.expiresAt - ttlMinutes * 60000,
                  expiresAt: link.expiresAt,
                },
              ]
            : [],
        agents: [...agents],
      }),
      setDefaultTtl: (value) => {
        ttlMinutes = value;
      },
      issueLink: ({ id, tokenDigest, now }) => {
        link = { id, digest: tokenDigest, expiresAt: now + ttlMinutes * 60000 };
        consumed = false;
        return { id, expiresAt: link.expiresAt };
      },
      revokeLink: (id, now) => {
        if (!link || consumed || link.id !== id || now >= link.expiresAt) return false;
        link = undefined;
        return true;
      },
      setAgentDisabled: (id, disabled) => {
        const agent = agents.find((item) => item.id === id);
        if (!agent) return false;
        agent.disabled = disabled;
        return true;
      },
      canEnroll: (digest, now) =>
        !!link && !consumed && link.digest === digest && now < link.expiresAt,
      consumeLink: (input, now) => {
        if (!link || consumed || link.digest !== input.tokenDigest || now >= link.expiresAt)
          return "denied";
        consumed = true;
        agents.push({ id: input.agentId, createdAt: now, disabled: false, online: false });
        return "registered";
      },
    });
  },
  close() {},
};
const resources = {
  "/": { contentType: "text/html; charset=utf-8", body: "<html><body></body></html>" },
  "/assets/admin.css": { contentType: "text/css", body: "" },
  "/assets/admin.js": { contentType: "text/javascript", body: "" },
  "/assets/gate.svg": { contentType: "image/svg+xml", body: "" },
};
const server = createGatewayServer({
  revision: "a".repeat(40),
  resources,
  admin: {
    host: "admin.example.test",
    issuer: "https://team.cloudflareaccess.com",
    audience: "a".repeat(64),
    email: "admin@example.test",
  },
  coordinator: {
    verify: async (token: string) =>
      token === "synthetic-access" ? { isCurrent: () => accessCurrent } : null,
    shutdown() {},
  },
  storageMode: "configured",
  isStopping: () => false,
  registration: { origin: "https://agent.example.test", store, issuer },
});
process.on("message", (value: unknown) => {
  if (value === "fail-store" || value === "restore-store") {
    storeUnavailable = value === "fail-store";
    process.send?.({ type: "store-changed" });
    return;
  }
  if (value === "hold-sign") {
    holdSign = true;
    process.send?.({ type: "sign-armed" });
    return;
  }
  if (value === "release-sign") {
    releaseSign?.();
    releaseSign = undefined;
    process.send?.({ type: "sign-released" });
    return;
  }
  if (value === "expire-link") {
    if (link) link.expiresAt = Date.now() - 1;
    process.send?.({ type: "link-expired" });
    return;
  }
  if (value === "expire-access" || value === "restore-access") {
    accessCurrent = value === "restore-access";
    process.send?.({ type: "access-changed" });
    return;
  }
  if (
    typeof value !== "object" ||
    value === null ||
    !("token" in value) ||
    typeof value.token !== "string"
  )
    return;
  const digest = createHash("sha256").update(Buffer.from(value.token, "base64url")).digest("hex");
  link = { id: "00000000-0000-4000-8000-000000000001", digest, expiresAt: Date.now() + 900000 };
  consumed = false;
  process.send?.({ type: "seeded" });
});
for (const signal of ["SIGTERM", "SIGINT"] as const)
  process.on(signal, () => {
    server.close();
    server.closeAllConnections();
  });
server.listen(8080, "127.0.0.1", () => process.send?.({ type: "ready" }));
