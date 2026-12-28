import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    entry: ["src/index.mjs"],
    platform: "neutral",
    format: "esm",
    clean: true,
    sourcemap: false,
  },
});
