import { defineConfig } from "vite-plus";
import { readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";

const pkijsPath = realpathSync(new URL("./node_modules/pkijs/package.json", import.meta.url));
const asn1jsPath = realpathSync(new URL("./node_modules/asn1js/package.json", import.meta.url));
const signatureModules = dirname(
  realpathSync(new URL("./node_modules/http-message-sig", import.meta.url)),
);
const fromPkijs = createRequire(pkijsPath);
const notices = [
  ["ws", dirname(realpathSync(new URL("./node_modules/ws/package.json", import.meta.url)))],
  ["http-message-sig", join(signatureModules, "http-message-sig")],
  ["structured-headers", join(signatureModules, "structured-headers")],
  ["pkijs", dirname(pkijsPath)],
  ["asn1js", dirname(asn1jsPath)],
  ["@noble/hashes", dirname(fromPkijs.resolve("@noble/hashes/sha2.js"))],
  ["@peculiar/utils", dirname(fromPkijs.resolve("@peculiar/utils/package.json"))],
  ["bytestreamjs", dirname(fromPkijs.resolve("bytestreamjs/package.json"))],
]
  .map(([name, path]) => `${name}\n${readFileSync(join(path, "LICENSE"), "utf8")}`)
  .join("\n");

export default defineConfig({
  pack: {
    entry: ["src/index.ts"],
    platform: "node",
    outputOptions: { codeSplitting: false, banner: `/*!\n${notices}\n*/` },
    target: "node24",
    format: "esm",
    clean: true,
    define: {
      "process.env.WS_NO_BUFFER_UTIL": '"1"',
      "process.env.WS_NO_UTF_8_VALIDATE": '"1"',
    },
    sourcemap: false,
    deps: {
      alwaysBundle: [
        "@agent-gateway/gateway-probes",
        "@agent-gateway/process-storage",
        "pkijs",
        "asn1js",
        "ws",
        "http-message-sig",
        "structured-headers",
      ],
    },
  },
});
