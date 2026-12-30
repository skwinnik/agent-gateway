import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    // The service installer copies just index.mjs into the user's home directory.
    deps: {
      alwaysBundle: [
        "@agent-gateway/protocol",
        "@agentclientprotocol/sdk",
        "@inquirer/prompts",
        "awilix",
        "commander",
        "tar-stream",
        "unbzip2-stream",
        "ws",
        "yauzl",
        "zod",
      ],
    },
    outputOptions: { codeSplitting: false },
  },
});
