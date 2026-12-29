import { describe } from "vite-plus/test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { requireAcceptedEntry } from "../source-fixture.mjs";
import { administrativeScenarios } from "./administrative-scenarios.mjs";
import { administrativeRoutes } from "./administrative-routes.mjs";
import { gatewayServingTests } from "./gateway-serving.mjs";
import { settings } from "./administrative-http.mjs";
import { registryAcceptance } from "./registry-acceptance.mjs";
import { tunnelAcceptance } from "./tunnel-acceptance.mjs";
import { agentRequestAcceptance } from "./agent-request-acceptance.mjs";
import { channelAccessAcceptance } from "./channel-access.mjs";

const entry = process.env.ACCEPTED_GATEWAY_ENTRY;
const revision = process.env.ACCEPTED_GATEWAY_REVISION;
assert.ok(
  typeof revision === "string" && /^[a-f0-9]{40}$/.test(revision),
  "Accepted SHA is required",
);
assert.ok(process.env.STORAGE_BUNDLES !== "1", "Package acceptance requires explicit entries");
assert.ok(
  revision === execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  "Accepted revision must match independent HEAD",
);
requireAcceptedEntry(entry);

describe("accepted administration", () => administrativeScenarios({ entry, revision }));
describe("accepted routes", () => administrativeRoutes({ entry, revision }));
describe("accepted serving disabled", () => gatewayServingTests(revision, {}, { entry }));
describe("accepted serving enabled", () => gatewayServingTests(revision, settings(), { entry }));
describe("accepted registry", () => registryAcceptance({ entry, revision }));
describe("accepted agent requests", () => agentRequestAcceptance({ entry, revision }));
describe("accepted channel access", () => channelAccessAcceptance({ entry, revision }));

describe("accepted agent tunnels", () => tunnelAcceptance({ entry, revision }));

import { resolve } from "node:path";
import { registerParentHostAcceptance } from "./observation-registration.ts";
import { registerHostPeerAcceptance } from "./host-tunnel-peer-scenarios.ts";
describe("accepted Host real gateway", () =>
  registerParentHostAcceptance({
    entry,
    revision,
    hostBundle: resolve("apps/agent-host/dist/index.mjs"),
  }));
describe("accepted Host independent peer", () =>
  registerHostPeerAcceptance(resolve("apps/agent-host/dist/index.mjs")));
