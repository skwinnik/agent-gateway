import { defineConfig } from "vite-plus";

export default defineConfig({
  test: {
    include: ["tests/fixtures/package-acceptance.mjs"],
    fileParallelism: false,
    sequence: { concurrent: false },
    silent: true,
  },
});
