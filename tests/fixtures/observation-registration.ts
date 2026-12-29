import { afterAll, beforeAll } from "vite-plus/test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { packObservationOwner } from "../../devops/observation-pack-owned.ts";
import { prepareHostGatewayResources, realHostGateway } from "./host-tunnel-gateway.ts";
import { registerHostTunnelAcceptance } from "./host-tunnel-scenarios.ts";
import { settleHostFixtures } from "./host-tunnel-process.ts";

// Keep the parent's two gates in its existing timeout. The 53-case observation
// matrix has its own command. Artifact parent gates must also use a packed owner.
export function registerParentHostAcceptance(options: {
  entry?: string;
  revision?: string;
  hostBundle?: string;
}): void {
  const directory = mkdtempSync(join(tmpdir(), "observation-parent-"));
  let resources = "";
  let ownedBundle: string | undefined;
  beforeAll(async () => {
    if (options.entry) {
      ownedBundle = (
        await packObservationOwner(join(directory, "owned"), join(directory, "pack.log"))
      ).path;
    } else resources = await prepareHostGatewayResources(directory);
  }, 65000);
  afterAll(() => rmSync(directory, { recursive: true, force: true }));
  registerHostTunnelAcceptance({
    hostBundle: options.hostBundle,
    get ownedBundle() {
      return ownedBundle;
    },
    async withGateway(run) {
      const gateway = await realHostGateway(resources, options.entry, options.revision);
      const failures: unknown[] = [];
      try {
        await run(gateway);
      } catch (error) {
        failures.push(error);
      } finally {
        await settleHostFixtures(failures, [() => gateway.close()]);
      }
    },
  });
}
