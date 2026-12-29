import { runDnsChild } from "../../packages/gateway-probes/src/dns-child.ts";
import { createHook } from "node:async_hooks";
import { open, close } from "node:fs";
import { createAdministrativeCoordinator } from "../../apps/gateway/src/administrative-coordinator.ts";
import { settings, signer } from "./administrative-http.mjs";

if (process.env.AGENT_GATEWAY_LOOKUP_CHILD === "1") runDnsChild();
else {
  const config = settings();
  // Native DNS denial uses only key 0; avoid generating an unused rotation key
  // inside the same five-second budget as the real three-second resolver timeout.
  const keys = [signer(config)];
  if (process.env.ADMIN_TEST_NATIVE_DNS !== "1") keys.push(signer(config));
  const identity = {
    issuer: config.GATEWAY_ACCESS_ISSUER,
    audience: config.GATEWAY_ACCESS_AUD,
    email: config.GATEWAY_ADMIN_EMAIL,
  };
  const coordinator = createAdministrativeCoordinator(identity);
  const controllers = new Map();
  const results = new Map();
  const assertions = new Map();
  let signatureCount = 0;
  const signatureObserver = createHook({
    init(_id, type) {
      if (type === "SIGNREQUEST") signatureCount++;
    },
  });
  process.channel.ref();
  process.on("message", async (message) => {
    if (!message.task23) return;
    const { id, action } = message;
    try {
      let value = true;
      if (action === "verify") {
        const controller = new AbortController();
        controllers.set(id, controller);
        if (message.aborted) controller.abort();
        const key = keys[message.key || 0];
        const token = message.reuse
          ? assertions.get(message.reuse)
          : message.malformed
            ? "invalid"
            : key.assertion(message.claims, message.header);
        assertions.set(id, token);
        let hook;
        if (message.signatureAdvance || message.signatureHold) {
          let held = false;
          hook = createHook({
            init(_id, type) {
              if (type !== "SIGNREQUEST") return;
              if (message.signatureHold && !held) {
                held = true;
                open(message.signatureHold, "r", (error, fd) => {
                  if (!error) close(fd, () => {});
                });
                process.send({ signatureBlocked: true });
              }
              if (message.signatureAdvance)
                queueMicrotask(() =>
                  process.emit("message", {
                    administrative: "control",
                    id: "signature-clock",
                    ...message.signatureAdvance,
                  }),
                );
            },
          });
          hook.enable();
        }
        try {
          const result = await coordinator.verify(token, controller.signal);
          results.set(id, result);
          value = result !== null && result.isCurrent() === true;
        } finally {
          hook?.disable();
        }
      } else if (action === "observeSignatures") {
        signatureCount = 0;
        signatureObserver.enable();
      } else if (action === "signatureCount") value = signatureCount;
      else if (action === "current") value = results.get(message.target)?.isCurrent() === true;
      else if (action === "abort") controllers.get(message.target)?.abort();
      else if (action === "shutdown") {
        coordinator.shutdown();
        coordinator.shutdown();
      } else if (action === "mutate") {
        identity.issuer = "https://other.example.test";
        identity.audience = "changed";
        identity.email = "other@example.test";
      } else if (action === "issuer") {
        let rejected = false;
        try {
          createAdministrativeCoordinator({ ...identity, issuer: message.issuer }).shutdown();
        } catch {
          rejected = true;
        }
        value = rejected;
      } else if (action === "exit") {
        coordinator.shutdown();
        process.disconnect();
        return;
      }
      process.send({ task23: true, id, value });
    } catch {
      process.send({ task23: true, id, failed: true });
    }
  });
  process.send({ task23Ready: true, keys: keys.map((key) => key.jwk) });
}
