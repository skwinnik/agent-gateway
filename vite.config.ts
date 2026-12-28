import { defineConfig } from "vite-plus";

export default defineConfig(({ mode }) => ({
  test: {
    include:
      mode === "storage-bundles"
        ? [
            "tests/storage-bundles.test.mjs",
            "packages/**/*.bundle.test.ts",
            "apps/**/*.bundle.test.ts",
          ]
        : [
            "tests/**/*.test.mjs",
            "tests/**/*.test.ts",
            "apps/**/*.test.ts",
            "apps/**/*.test.tsx",
            "packages/**/*.test.ts",
            "packages/**/*.test.tsx",
            "devops/**/*.test.ts",
            "devops/**/*.test.tsx",
          ],
    exclude:
      mode === "storage-bundles"
        ? ["**/node_modules/**"]
        : [
            "**/node_modules/**",
            "tests/storage-bundles.test.mjs",
            "packages/**/*.bundle.test.ts",
            "apps/**/*.bundle.test.ts",
          ],
    fileParallelism: false,
  },
  fmt: {
    ignorePatterns: [".agents/skills/**"],
  },
  lint: {
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "@agent-gateway/gateway",
                "@agent-gateway/gateway/*",
                "@agent-gateway/agent-host",
                "@agent-gateway/agent-host/*",
                "@agent-gateway/telegram",
                "@agent-gateway/telegram/*",
                "@agent-gateway/gateway-admin",
                "@agent-gateway/gateway-admin/*",
                "**/apps/**",
                "**/gateway/**",
                "**/agent-host/**",
                "**/telegram/**",
                "**/gateway-admin/**",
              ],
              message: "Share contracts through packages; applications cannot import applications.",
            },
          ],
        },
      ],
      "vite-plus/prefer-vite-plus-imports": "error",
      "vite-plus/vitest-matcher-types": "error",
    },
    overrides: [{ files: ["tests/**"], rules: { "no-restricted-imports": "off" } }],
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    options: { typeAware: true, typeCheck: true },
  },
}));
