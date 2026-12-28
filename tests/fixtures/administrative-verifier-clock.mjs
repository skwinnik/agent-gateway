import { createHook } from "node:async_hooks";
import { verifyAdministrativeAssertion } from "../../apps/gateway/src/administrative-verifier.mjs";
import { settings, signer } from "./administrative-http.mjs";

// Reuse the acknowledged, test-only preload clock; no production clock injection.
async function run() {
  process.channel.ref();
  const config = settings();
  const key = signer(config);
  const identity = {
    issuer: config.GATEWAY_ACCESS_ISSUER,
    audience: config.GATEWAY_ACCESS_AUD,
    email: config.GATEWAY_ADMIN_EMAIL,
  };
  const token = key.assertion({ exp: Math.floor(Date.now() / 1000) + 60 });
  const released = new Promise((resolveRelease) => {
    process.on("message", (message) => {
      if (message.verifierRelease) resolveRelease();
    });
  });
  if (process.argv[2] === "signature") {
    const expires = Math.floor(Date.now() / 1000) + 60;
    const assertion = key.assertion({ exp: expires });
    let lookupCalls = 0;
    let signatureJobs = 0;
    let signatureId;
    let advanced = false;
    let completed = false;
    let ordered = true;
    const wall = Number(process.argv[3]);
    const hook = createHook({
      init(id, type) {
        if (type !== "SIGNREQUEST") return;
        signatureJobs++;
        signatureId = id;
        ordered &&= lookupCalls === 1 && Date.now() / 1000 < expires;
        // Node dispatches the real WebCrypto job before this microtask runs.
        // Microtasks drain before its completion callback, so the existing
        // preload clock advances strictly inside the asynchronous signature
        // interval, without replacing crypto/jose functions or delaying lookup.
        queueMicrotask(() => {
          ordered &&= !completed && !advanced;
          process.emit("message", {
            administrative: "control",
            id: "signature-clock",
            wall,
          });
          advanced = true;
        });
      },
      before(id) {
        if (id !== signatureId) return;
        ordered &&= advanced && !completed;
        completed = true;
      },
    });
    process.send({ verifierReady: true, valid: Date.now() / 1000 < expires });
    await released;
    let result;
    hook.enable();
    try {
      result = await verifyAdministrativeAssertion(assertion, identity, () => {
        lookupCalls++;
        return key.publicKey;
      });
    } finally {
      hook.disable();
    }
    process.send({
      signatureJobs,
      lookupCalls,
      ordered: ordered && advanced && completed,
      // Check the verifier's returned decision, not a later isCurrent() call:
      // a stale pre-signature time read must fail the expiry case.
      authorized: result !== null,
    });
  } else if (process.argv[2] === "pending") {
    const pending = verifyAdministrativeAssertion(token, identity, async () => {
      process.send({ verifierReady: true, valid: true });
      await released;
      return key.publicKey;
    });
    const result = await pending;
    process.send({ valid: result === null });
  } else {
    const result = await verifyAdministrativeAssertion(token, identity, () => key.publicKey);
    process.send({ verifierReady: true, valid: result?.isCurrent() === true });
    await released;
    const current = result?.isCurrent();
    const repeated = await verifyAdministrativeAssertion(token, identity, () => key.publicKey);
    process.send({ valid: current === false && repeated === null });
  }
  process.disconnect();
}
run().catch(() => {
  // Never send exceptions, assertions or key material to the parent or stderr.
  process.send?.({ valid: false });
  process.exitCode = 1;
  process.disconnect();
});
