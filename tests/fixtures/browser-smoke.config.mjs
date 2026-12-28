import { defineConfig } from "vite-plus";

export default defineConfig({
  test: {
    include: ["tests/fixtures/administration.smoke.mjs"],
    fileParallelism: false,
    testTimeout: 25000,
    hookTimeout: 10000,
    silent: true,
  },
});
