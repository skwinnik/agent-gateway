import { runDnsChild } from "../../packages/gateway-probes/src/dns-child.ts";
import { runCopyChild } from "../../packages/process-storage/src/copy-child.ts";
import { readFileSync } from "node:fs";
import type { GatewayResources } from "../../packages/admin-ui/src/build.ts";

function isResources(value: unknown): value is GatewayResources {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const expected = new Map([
    ["/", "text/html; charset=utf-8"],
    ["/assets/admin.css", "text/css; charset=utf-8"],
    ["/assets/admin.js", "text/javascript; charset=utf-8"],
    ["/assets/gate.svg", "image/svg+xml"],
  ]);
  if (Object.keys(value).length !== expected.size) return false;
  return Object.entries(value).every(
    ([path, item]) =>
      expected.has(path) &&
      typeof item === "object" &&
      item !== null &&
      "body" in item &&
      typeof item.body === "string" &&
      "contentType" in item &&
      item.contentType === expected.get(path),
  );
}

if (process.env.AGENT_GATEWAY_COPY_CHILD === "1") runCopyChild();
else if (process.env.AGENT_GATEWAY_LOOKUP_CHILD === "1") runDnsChild();
else {
  const { runGateway } = await import("../../apps/gateway/src/gateway.ts");
  const file = process.env.SOURCE_RESOURCES_FILE;
  if (!file) throw new Error("Missing source resources");
  const resources: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (!isResources(resources)) throw new Error("Invalid source resources");
  process.send?.({ ready: true });
  await runGateway(process.env.SOURCE_FIXTURE_REVISION ?? "", resources);
}
