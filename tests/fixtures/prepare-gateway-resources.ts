import { writeFileSync } from "node:fs";
import { buildGatewayResources } from "../../packages/admin-ui/src/build.ts";

const target = process.argv[2];
if (!target) throw new Error("Missing resource destination");
const resources = await buildGatewayResources();
writeFileSync(target, JSON.stringify(resources), { mode: 0o600, flag: "wx" });
