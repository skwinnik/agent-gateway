import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    entry: ["src/index.mjs"],
    platform: "node",
    outputOptions: { codeSplitting: false },
    plugins: [
      {
        name: "lazy-storage-builtin",
        transform(code, id) {
          if (!id.includes("/process-storage/src/")) return;
          // Keep builtin resolution inside the dynamically initialized storage module.
          // An external ESM import would be hoisted even in a single-file bundle.
          return code.replace(
            'import { DatabaseSync } from "node:sqlite";',
            'const { DatabaseSync } = process.getBuiltinModule("node:sqlite");',
          );
        },
      },
    ],
    target: "node24",
    format: "esm",
    clean: true,
    sourcemap: false,
    deps: { alwaysBundle: ["@agent-gateway/gateway-probes", "@agent-gateway/process-storage"] },
  },
});
