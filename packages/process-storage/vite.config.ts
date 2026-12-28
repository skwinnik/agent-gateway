import { defineConfig } from "vite-plus";
export default defineConfig({
  pack: {
    entry: ["src/packed-entry.ts"],
    platform: "node",
    outputOptions: { entryFileNames: "index.mjs" },
    target: "node24",
    format: "esm",
    clean: true,
    sourcemap: false,
  },
});
