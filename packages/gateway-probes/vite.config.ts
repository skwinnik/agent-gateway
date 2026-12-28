import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    entry: {
      index: "src/index.ts",
      "isolated-lookup": "src/packed-lookup.ts",
    },
    platform: "node",
    target: "node24",
    format: "esm",
    clean: true,
    sourcemap: false,
  },
});
