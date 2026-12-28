import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { defineConfig } from "vite-plus";

const joseLicense = readFileSync(
  new URL("./node_modules/jose/LICENSE.md", import.meta.url),
  "utf8",
);
const revision = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
if (!/^[a-f0-9]{40}$/.test(revision)) throw new Error("Invalid source revision");

export default defineConfig({
  pack: {
    entry: ["src/index.mjs"],
    platform: "node",
    outputOptions: { codeSplitting: false, banner: `/*!\n${joseLicense}*/` },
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
    deps: {
      alwaysBundle: [
        "@agent-gateway/gateway-probes",
        "@agent-gateway/process-storage",
        "@agent-gateway/admin-ui",
        "jose",
      ],
    },
    target: "node24",
    format: "esm",
    sourcemap: false,
    clean: true,
    define: { __GATEWAY_REVISION__: JSON.stringify(revision) },
  },
});
