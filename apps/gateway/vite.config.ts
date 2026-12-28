import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { defineConfig } from "vite-plus";
import { buildGatewayResources } from "@agent-gateway/admin-ui/build";

const joseLicense = readFileSync(
  new URL("./node_modules/jose/LICENSE.md", import.meta.url),
  "utf8",
);
const pkijsModules = dirname(realpathSync(new URL("./node_modules/pkijs", import.meta.url)));
const asn1jsModules = dirname(realpathSync(new URL("./node_modules/asn1js", import.meta.url)));
const notices = [
  ["ws", readFileSync(new URL("./node_modules/ws/LICENSE", import.meta.url), "utf8")],
  ["jose", joseLicense],
  [
    "http-message-sig",
    readFileSync(new URL("./node_modules/http-message-sig/LICENSE", import.meta.url), "utf8"),
  ],
  [
    "structured-headers",
    readFileSync(new URL("./node_modules/structured-headers/LICENSE", import.meta.url), "utf8"),
  ],
  ["pkijs", readFileSync(join(pkijsModules, "pkijs", "LICENSE"), "utf8")],
  ["asn1js", readFileSync(join(asn1jsModules, "asn1js", "LICENSE"), "utf8")],
  ["@noble/hashes", readFileSync(join(pkijsModules, "@noble", "hashes", "LICENSE"), "utf8")],
  ["@peculiar/utils", readFileSync(join(pkijsModules, "@peculiar", "utils", "LICENSE"), "utf8")],
  ["bytestreamjs", readFileSync(join(pkijsModules, "bytestreamjs", "LICENSE"), "utf8")],
];
const revision = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
if (!/^[a-f0-9]{40}$/.test(revision)) throw new Error("Invalid source revision");

export default defineConfig(async () => ({
  pack: {
    entry: ["src/packed-entry.ts"],
    platform: "node",
    outputOptions: {
      codeSplitting: false,
      entryFileNames: "index.mjs",
      banner: notices.map(([name, license]) => `/*! ${name} LICENSE\n${license}\n*/`).join("\n"),
    },
    deps: {
      alwaysBundle: [
        "@agent-gateway/gateway-probes",
        "@agent-gateway/process-storage",
        "@agent-gateway/admin-ui",
        "jose",
        "http-message-sig",
        "structured-headers",
        "pkijs",
        "asn1js",
        "ws",
      ],
    },
    target: "node24",
    format: "esm",
    sourcemap: false,
    clean: true,
    define: {
      "process.env.WS_NO_BUFFER_UTIL": '"1"',
      "process.env.WS_NO_UTF_8_VALIDATE": '"1"',
      __GATEWAY_REVISION__: JSON.stringify(revision),
      __GATEWAY_RESOURCES__: JSON.stringify(await buildGatewayResources()),
    },
  },
}));
