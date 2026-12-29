import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe } from "vite-plus/test";
import { parseObservationInput } from "../../devops/observation-contract.ts";
import {
  checkArtifact,
  noInstalledDependencies,
  verifySourceLinks,
} from "../../devops/observation-artifacts.ts";
import { registerNativeObservationAcceptance } from "./native-observation-scenarios.ts";
import { registerHostGatewayObservationAcceptance } from "./host-observation-gateway.ts";
import { registerHostObservationAcceptance } from "./host-observation-scenarios.ts";
import { registerHostTunnelAcceptance } from "./host-tunnel-scenarios.ts";
import { registerHostPeerAcceptance } from "./host-tunnel-peer-scenarios.ts";
import { realHostGateway } from "./host-tunnel-gateway.ts";
import { settleHostFixtures } from "./host-tunnel-process.ts";
import type { GatewayObservationHarness } from "./host-observation-gateway.ts";

const config = process.env.OBSERVATION_INPUT;
const mode = process.env.OBSERVATION_MODE;
assert.ok(config && mode, "Observation helper input required");
assert.equal(process.env.STORAGE_BUNDLES, undefined, "Explicit artifact matrix only");
const raw: unknown = JSON.parse(readFileSync(config, "utf8"));
const input = parseObservationInput(mode, raw);
assert.match(process.versions.node, /^24\./);
if (input.mode === "source") verifySourceLinks();
else
  for (const artifact of [input.gateway, input.host, input.owned]) {
    checkArtifact(artifact);
    noInstalledDependencies(artifact.path);
  }
const entry = input.mode === "source" ? undefined : input.gateway.path;
const hostBundle = input.mode === "source" ? undefined : input.host.path;
const ownedBundle = input.mode === "source" ? undefined : input.owned.path;
const resourcesFile = input.mode === "source" ? input.resourcesFile : undefined;
assert.ok(
  input.mode !== "source" || resourcesFile,
  "UI resources must be prepared once before source launches",
);
const options = {
  hostBundle,
  ownedBundle,
  async withGateway(
    run: (harness: GatewayObservationHarness) => Promise<void>,
    measureQueues = false,
  ): Promise<void> {
    const gateway = await realHostGateway(
      resourcesFile ?? "",
      entry,
      input.revision,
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
};
describe("observation native", () =>
  registerNativeObservationAcceptance({ entry, revision: input.revision, resourcesFile }));
describe("observation Host gateway", () => registerHostGatewayObservationAcceptance(options));
describe("observation Host lifecycle", () => registerHostTunnelAcceptance(options));
describe("observation Host peer", () =>
  registerHostObservationAcceptance({ hostBundle, ownedBundle }));
describe("observation Host transport", () => registerHostPeerAcceptance(hostBundle));
