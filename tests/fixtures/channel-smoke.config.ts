import { defineConfig } from "vite-plus";

export default defineConfig({
  test: {
    include: ["tests/fixtures/channel.smoke.mjs"],
    fileParallelism: false,
    testTimeout: 45000,
    hookTimeout: 10000,
    silent: true,
  },
});
