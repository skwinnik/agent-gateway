import { openStore } from "@agent-gateway/process-storage";
import { X509Certificate } from "node:crypto";
import { createGatewayServer } from "./serving.ts";
import { createGatewayLifecycle } from "./lifecycle.ts";
import { tunnelIdentity } from "./tunnel-test-fixture.ts";

const [stateDir, phase] = process.argv.slice(2);
if (
  !stateDir ||
  !["verification", "late-verification", "initialization", "heartbeat", "closing"].includes(
    phase ?? "",
  )
)
  throw new Error("Invalid fixture arguments");
const identity = await tunnelIdentity();
const store = openStore({ role: "gateway", stateDir, create: true });
store.transaction((tx) => {
  tx.initializeRegistry(identity.issuer);
  tx.issueLink({
    id: "00000000-0000-4000-8000-000000000001",
    tokenDigest: "b".repeat(64),
    now: Date.now(),
  });
  const result = tx.consumeLink(
    {
      ...identity.credential,
      tokenDigest: "b".repeat(64),
      issuerCertificatePem: identity.issuer.issuerCertificatePem,
      expiresAt: Date.parse(new X509Certificate(identity.credential.certificatePem).validTo),
    },
    Date.now(),
  );
  if (result !== "registered") throw new Error("Fixture enrollment failed");
});
const lifecycle = createGatewayLifecycle();
lifecycle.setStore(store);
let release: (() => void) | undefined;
if (phase === "verification" || phase === "late-verification") {
  const verify = crypto.subtle.verify.bind(crypto.subtle);
  let hold = true;
  const held: typeof crypto.subtle.verify = async (algorithm, key, signature, data) => {
    if (hold) {
      hold = false;
      await new Promise<void>((resolve) => {
        release = resolve;
        process.send?.({ type: "verifying" });
      });
    }
    return verify(algorithm, key, signature, data);
  };
  Object.defineProperty(crypto.subtle, "verify", { value: held });
}
const server = createGatewayServer({
  revision: "a".repeat(40),
  resources: {
    "/": { contentType: "text/html", body: "" },
    "/assets/admin.css": { contentType: "text/css", body: "" },
    "/assets/admin.js": { contentType: "text/javascript", body: "" },
    "/assets/gate.svg": { contentType: "image/svg+xml", body: "" },
  },
  admin: null,
  coordinator: null,
  storageMode: "configured",
  isStopping: () => lifecycle.stopping,
  registration: { origin: "https://agent.example.test", issuer: identity.issuer, store },
});
lifecycle.setServer(server);
const watchdog = setTimeout(() => {
  lifecycle.markFailure();
  lifecycle.shutdown();
}, 35000);
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, () => {
    if (phase === "late-verification") release?.();
    clearTimeout(watchdog);
    process.disconnect?.();
  });
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("Missing port");
process.send?.({ type: "ready", port: address.port, headers: await identity.proof() });
