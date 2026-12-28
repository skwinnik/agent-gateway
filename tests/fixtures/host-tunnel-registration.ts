import { beforeAll, afterAll } from "vite-plus/test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { prepareHostGatewayResources, realHostGateway } from "./host-tunnel-gateway.ts";
import { registerHostTunnelAcceptance } from "./host-tunnel-scenarios.ts";

export function registerRealHostAcceptance(
  options: {
    entry?: string;
    revision?: string;
    hostBundle?: string;
  } = {},
): void {
  const directory = mkdtempSync(join(tmpdir(), "host-tunnel-resources-"));
  let resources = "";
  beforeAll(async () => {
    if (!options.entry) resources = await prepareHostGatewayResources(directory);
  }, 35000);
  afterAll(() => rmSync(directory, { recursive: true, force: true }));
  registerHostTunnelAcceptance({
    hostBundle: options.hostBundle,
    async withGateway(run) {
      const gateway = await realHostGateway(resources, options.entry, options.revision);
      try {
        await run(gateway);
      } finally {
        await gateway.close();
      }
    },
  });
}
