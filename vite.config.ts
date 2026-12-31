import { defineConfig } from "vite-plus";

const replacements = {
  button: "Button",
  input: "Input, SearchInput, Checkbox or Radio",
  textarea: "Textarea",
  select: "Select",
  dialog: "Dialog",
  table: "Table",
  caption: "TableCaption",
  thead: "TableHeader",
  tbody: "TableBody",
  tfoot: "TableFooter",
  tr: "TableRow",
  th: "TableHead",
  td: "TableCell",
};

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
      "scripts/lint/**/*.spec.ts",
    ],
  },
  fmt: {
    ignorePatterns: [".agents/skills/**", "CHANGELOG.md", ".release-please-manifest.json"],
  },
  lint: {
    overrides: [
      {
        files: ["apps/*/src/**/*.{ts,tsx}"],
        rules: {
          "ui-kit/component-origin": "error",
          "no-restricted-imports": [
            "error",
            {
              patterns: [
                {
                  group: [
                    "radix-ui",
                    "radix-ui/**",
                    "@radix-ui/**",
                    "**/components/ui",
                    "**/components/ui/**",
                    "./ui",
                    "./ui/**",
                    "../**/ui",
                    "../**/ui/**",
                    "**/packages/ui-kit",
                    "**/packages/ui-kit/**",
                  ],
                  message:
                    "Use public controls from @agent-gateway/ui-kit or extend packages/ui-kit.",
                },
                {
                  group: ["@agent-gateway/ui-kit/**", "!@agent-gateway/ui-kit/theme.css"],
                  message: "Import from @agent-gateway/ui-kit or @agent-gateway/ui-kit/theme.css.",
                },
              ],
            },
          ],
        },
      },
      {
        files: ["apps/*/src/**/*.tsx"],
        plugins: ["unicorn", "typescript", "oxc", "react"],
        rules: {
          "react/forbid-elements": [
            "error",
            {
              forbid: Object.entries(replacements).map(([element, replacement]) => ({
                element,
                message: `Use ${replacement} from @agent-gateway/ui-kit.`,
              })),
            },
          ],
        },
      },
    ],
    rules: {
      "vite-plus/prefer-vite-plus-imports": "error",
      "vite-plus/vitest-matcher-types": "error",
    },
    jsPlugins: [
      { name: "vite-plus", specifier: "vite-plus/oxlint-plugin" },
      { name: "ui-kit", specifier: "./scripts/lint/ui-kit.ts" },
    ],
    options: { typeAware: true, typeCheck: true },
  },
});
