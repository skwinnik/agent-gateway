import { expect, test } from "vite-plus/test";
import { spawnSync } from "node:child_process";

const config = `sha256:${"a".repeat(64)}`;
const valid = {
  schemaVersion: 2,
  mediaType: "application/vnd.oci.image.manifest.v1+json",
  config: { digest: config },
  layers: [],
};

test.each([
  ["valid", JSON.stringify(valid), true],
  ["valid annotations", JSON.stringify({ ...valid, annotations: { source: "synthetic" } }), true],
  ["index", JSON.stringify({ ...valid, manifests: [] }), false],
  [
    "wrong media type",
    JSON.stringify({ ...valid, mediaType: "application/vnd.oci.image.index.v1+json" }),
    false,
  ],
  ["missing config", JSON.stringify({ ...valid, config: {} }), false],
  ["wrong digest type", JSON.stringify({ ...valid, config: { digest: 1 } }), false],
  ["unknown field", JSON.stringify({ ...valid, arbitrary: true }), false],
  ["invalid annotation", JSON.stringify({ ...valid, annotations: { source: 1 } }), false],
  [
    "duplicate key",
    `{"schemaVersion":2,"schemaVersion":2,"mediaType":"application/vnd.oci.image.manifest.v1+json","config":{"digest":"${config}"},"layers":[]}`,
    false,
  ],
  [
    "invalid constant",
    `{"schemaVersion":2,"mediaType":"application/vnd.oci.image.manifest.v1+json","config":{"digest":"${config}"},"layers":[NaN]}`,
    false,
  ],
] as const)("OCI manifest config extraction: %s", (_label, input, accepted) => {
  const result = spawnSync("/usr/bin/python3", ["-I", "devops/manifest-config.py"], {
    input,
    encoding: "utf8",
  });
  expect(result.status === 0, result.stderr).toBe(accepted);
  if (accepted) expect(result.stdout).toBe(`${config}\n`);
});
