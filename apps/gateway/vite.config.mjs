import { execFileSync } from "node:child_process";
import { defineConfig } from "vite-plus";

const revision = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
if (!/^[a-f0-9]{40}$/.test(revision)) throw new Error("Invalid source revision");

export default defineConfig({
  pack: {
    entry: ["src/index.mjs"],
    platform: "node",
    deps: { alwaysBundle: ["@agent-gateway/gateway-probes"] },
    target: "node24",
    format: "esm",
    sourcemap: false,
    clean: true,
    define: { __GATEWAY_REVISION__: JSON.stringify(revision) },
  },
});
