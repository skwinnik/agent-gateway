import { runGateway } from "./gateway.ts";
import { buildGatewayResources } from "@agent-gateway/admin-ui/build";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const revision = execFileSync("git", ["rev-parse", "HEAD"], {
  cwd: fileURLToPath(new URL("../../../", import.meta.url)),
  encoding: "utf8",
  timeout: 5000,
  killSignal: "SIGKILL",
}).trim();

await runGateway(revision, await buildGatewayResources());
