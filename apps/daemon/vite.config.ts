import { defineConfig } from "vite-plus";
import { readFileSync } from "node:fs";

export default defineConfig({
  pack: [
    {
      entry: ["src/index.ts"],
      deps: {
        alwaysBundle: [
          "@agent-gateway/protocol",
          "@agentclientprotocol/sdk",
          "@inquirer/prompts",
          /^@modelcontextprotocol\//,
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
    {
      entry: ["src/runtimes/pi/index.ts"],
      outDir: "dist/runtimes/pi",
      deps: {
        alwaysBundle: [
          "@agent-gateway/protocol",
          "@agentclientprotocol/sdk",
          /^@earendil-works\//,
          /^@modelcontextprotocol\//,
          "zod",
        ],
      },
      inputOptions: { treeshake: { moduleSideEffects: (id) => !id.includes("/@earendil-works/") } },
      outputOptions: { codeSplitting: false },
      plugins: [
        {
          name: "pi-assets",
          generateBundle(_, bundle) {
            for (const fileName of ["LICENSE", "NOTICE", "LICENSE.pi"]) {
              this.emitFile({
                type: "asset",
                fileName,
                source: readFileSync("src/runtimes/pi/" + fileName),
              });
            }
            this.emitFile({
              type: "asset",
              fileName: "package.json",
              source: readFileSync("node_modules/@earendil-works/pi-coding-agent/package.json"),
            });
            const licenses = new Map<string, string>();
            for (const chunk of Object.values(bundle)) {
              if (chunk.type !== "chunk") continue;
              for (const id of Object.keys(chunk.modules)) {
                const match = /^(.*\/node_modules\/)((?:@[^/]+\/)?[^/]+)\//.exec(id);
                if (!match) continue;
                const [, root, name] = match;
                if (name.startsWith("@earendil-works/") || licenses.has(name)) continue;
                licenses.set(name, readFileSync(root + name + "/LICENSE", "utf8"));
              }
            }
            this.emitFile({
              type: "asset",
              fileName: "THIRD-PARTY",
              source: [...licenses]
                .sort(([a], [b]) => a.localeCompare(b))
                .map(([name, license]) => name + "\n" + license)
                .join("\n"),
            });
          },
        },
      ],
    },
  ],
});
