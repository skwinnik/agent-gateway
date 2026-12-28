import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    entry: ["src/build.ts"],
    platform: "node",
    target: "node24",
    format: "esm",
    clean: true,
    sourcemap: false,
    deps: { neverBundle: ["vite-plus"] },
  },
});
