import { defineConfig } from "vite-plus";

export default defineConfig({
  staged: {
    "*.{ts,tsx,mts,cts}": ["vp fmt --check", "vp lint --deny-warnings"],
    "*.{json,jsonc,md,yaml,yml}": "vp fmt --check --no-error-on-unmatched-pattern",
  },
  test: {
    include: [
      "apps/*/src/**/*.spec.ts",
      "packages/*/src/**/*.spec.ts",
      "scripts/release/**/*.spec.ts",
    ],
  },
  fmt: {
    ignorePatterns: [".agents/skills/**", "CHANGELOG.md", ".release-please-manifest.json"],
  },
  lint: {
    overrides: [
      {
        files: ["apps/gateway/src/**/*.tsx"],
        plugins: ["unicorn", "typescript", "oxc", "react"],
        rules: {
          "react/forbid-elements": [
            "error",
            { forbid: [{ element: "select", message: "Use Select from components/ui/select." }] },
          ],
        },
      },
    ],
    rules: {
      "vite-plus/prefer-vite-plus-imports": "error",
      "vite-plus/vitest-matcher-types": "error",
    },
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    options: { typeAware: true, typeCheck: true },
  },
});
