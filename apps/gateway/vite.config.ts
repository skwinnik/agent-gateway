import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { defineConfig } from "vite-plus";
import { buildGatewayResources } from "@agent-gateway/admin-ui/build";

const joseLicense = readFileSync(
  new URL("./node_modules/jose/LICENSE.md", import.meta.url),
  "utf8",
);
const revision = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
if (!/^[a-f0-9]{40}$/.test(revision)) throw new Error("Invalid source revision");

export default defineConfig(async () => ({
  pack: {
    entry: ["src/packed-entry.ts"],
    platform: "node",
    outputOptions: {
      codeSplitting: false,
      entryFileNames: "index.mjs",
      banner: `/*!\n${joseLicense}*/`,
    },
    deps: {
      alwaysBundle: [
        "@agent-gateway/gateway-probes",
        "@agent-gateway/process-storage",
        "@agent-gateway/admin-ui",
        "jose",
      ],
    },
    target: "node24",
    format: "esm",
    sourcemap: false,
    clean: true,
    define: {
      __GATEWAY_REVISION__: JSON.stringify(revision),
      __GATEWAY_RESOURCES__: JSON.stringify(await buildGatewayResources()),
    },
  },
}));
