import type { UserConfig } from "@commitlint/types";

export default {
  extends: ["@commitlint/config-conventional"],
  defaultIgnores: false,
  parserPreset: {
    parserOpts: {
      headerPattern: /^(\w+)(?:\(([^()]+)\))?!?: (\S.*)$/,
      headerCorrespondence: ["type", "scope", "subject"],
    },
  },
  rules: {
    // Squash bodies include PR descriptions and generated changelog links.
    "body-max-line-length": [0],
    "footer-max-line-length": [0],
    "subject-case": [0],
    "subject-full-stop": [0],
  },
} satisfies UserConfig;
