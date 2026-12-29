import { defineConfig } from "vite-plus";
export default defineConfig({
  test: {
    include: ["tests/fixtures/observation-acceptance.ts"],
    fileParallelism: false,
    sequence: { concurrent: false },
    silent: true,
    retry: 0,
    allowOnly: false,
    testTimeout: 55000,
    hookTimeout: 35000,
  },
});
