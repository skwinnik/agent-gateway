import { defineConfig } from "vite-plus";

export default defineConfig({
  test: {
    include: ["tests/fixtures/registry.smoke.mjs"],
    fileParallelism: false,
    testTimeout: 30000,
    hookTimeout: 10000,
    silent: true,
  },
});
