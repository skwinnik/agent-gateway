import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    entry: ["src/index.ts"],
    platform: "node",
    outputOptions: { codeSplitting: false },
    target: "node24",
    format: "esm",
    clean: true,
    sourcemap: false,
    deps: { alwaysBundle: ["@agent-gateway/gateway-probes", "@agent-gateway/process-storage"] },
  },
});
