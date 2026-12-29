import { beforeAll, afterAll } from "vite-plus/test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { prepareHostGatewayResources, realHostGateway } from "./host-tunnel-gateway.ts";
import { settleHostFixtures } from "./host-tunnel-process.ts";
import { registerHostGatewayObservationAcceptance } from "./host-observation-gateway.ts";
import { registerHostTunnelAcceptance } from "./host-tunnel-scenarios.ts";

export function registerRealHostAcceptance(
  options: {
    entry?: string;
    revision?: string;
    hostBundle?: string;
    ownedBundle?: string;
  } = {},
): void {
  const directory = mkdtempSync(join(tmpdir(), "host-tunnel-resources-"));
  let resources = "";
  beforeAll(async () => {
    if (!options.entry) resources = await prepareHostGatewayResources(directory);
  }, 35000);
  afterAll(() => rmSync(directory, { recursive: true, force: true }));
  registerHostGatewayObservationAcceptance({
    hostBundle: options.hostBundle,
    ownedBundle: options.ownedBundle,
    async withGateway(run, measureQueues = false) {
      const gateway = await realHostGateway(
        resources,
        options.entry,
        options.revision,
        measureQueues,
      );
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
  registerHostTunnelAcceptance({
    hostBundle: options.hostBundle,
    ownedBundle: options.ownedBundle,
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
