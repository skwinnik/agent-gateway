import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    // The service installer copies just index.mjs into the user's home directory.
    deps: { alwaysBundle: ["@agent-gateway/protocol", "awilix", "commander", "ws", "zod"] },
    outputOptions: { codeSplitting: false },
  },
});
