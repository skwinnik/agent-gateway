import { isRevision } from "@agent-gateway/gateway-probes";
import { runDnsChild } from "@agent-gateway/gateway-probes/dns-child";
import { runCopyChild } from "@agent-gateway/process-storage/copy-child";
import type { GatewayResources } from "@agent-gateway/admin-ui/build";
import { createAdministrativeCoordinator } from "./administrative-coordinator.ts";
import { administrativeConfiguration } from "./configuration.ts";
import { dispatchGateway } from "./command.ts";
import { createGatewayLifecycle } from "./lifecycle.ts";
import { createGatewayServer } from "./serving.ts";

export async function runGateway(revision: string, resources: GatewayResources): Promise<void> {
  if (process.env.AGENT_GATEWAY_COPY_CHILD === "1") {
    runCopyChild();
    return;
  }
  if (process.env.AGENT_GATEWAY_LOOKUP_CHILD === "1") {
    runDnsChild();
    return;
  }
  if (!isRevision(revision)) throw new Error("Invalid baked revision");

  const dispatch = await dispatchGateway(process.argv.slice(2));
  if (dispatch.kind === "exit") {
    process.exitCode = dispatch.code;
    return;
  }
  const admin = administrativeConfiguration();
  if (admin === false) {
    console.error("gateway: administrative configuration invalid");
    process.exitCode = 1;
    return;
  }

  const lifecycle = createGatewayLifecycle();
  try {
    const coordinator = admin ? createAdministrativeCoordinator(admin) : null;
    lifecycle.setCoordinator(coordinator);
    let configured = false;
    if (dispatch.stateDir) {
      try {
        const { openStore } = await import("@agent-gateway/process-storage");
        if (!lifecycle.stopping) {
          lifecycle.setStore(openStore({ role: "gateway", stateDir: dispatch.stateDir }));
          configured = true;
        }
      } catch {
        console.error("gateway: storage unavailable");
        lifecycle.markFailure();
      }
    }
    if (lifecycle.failed || lifecycle.stopping) {
      lifecycle.finish();
      return;
    }
    const server = createGatewayServer({
      revision,
      resources,
      admin,
      coordinator,
      storageMode: configured ? "configured" : "diskless",
      isStopping: () => lifecycle.stopping,
    });
    lifecycle.setServer(server);
    server.listen(8080, "0.0.0.0");
  } catch {
    console.error("gateway: startup failed");
    lifecycle.markFailure();
    lifecycle.shutdown();
  }
}
