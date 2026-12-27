import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    entry: ["src/index.mjs"],
    platform: "node",
    target: "node24",
    format: "esm",
    clean: true,
    sourcemap: false,
    deps: { alwaysBundle: ["@agent-gateway/gateway-probes"] },
  },
});
