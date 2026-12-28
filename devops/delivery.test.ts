import { lstatSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { deepStrictEqual } from "node:assert/strict";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test, expect } from "vite-plus/test";
import YAML from "yaml";

// Every key, step, permission, environment value and pin is a closed contract.
const contracts = [
  {
    path: ".github/workflows/delivery.yml",
    expected: {
      name: "Public delivery",
      on: { pull_request: null, push: { branches: ["main"] } },
      permissions: {},
      jobs: {
        check: {
          "runs-on": "ubuntu-24.04",
          permissions: { contents: "read" },
          outputs: {
            artifact_id: "${{ steps.upload.outputs.artifact-id }}",
            checksum: "${{ steps.image.outputs.checksum }}",
            manifest: "${{ steps.image.outputs.manifest }}",
            source: "${{ github.sha }}",
            run: "${{ github.run_id }}",
            attempt: "${{ github.run_attempt }}",
          },
          steps: [
            {
              uses: "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1",
              with: { ref: "${{ github.sha }}", "persist-credentials": false },
            },
            {
              uses: "actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce",
              with: { "node-version": "24.21.0", "package-manager-cache": false },
            },
            { name: "Bootstrap pnpm", run: 'bash devops/bootstrap-pnpm.sh "$RUNNER_TEMP/pnpm"' },
            { name: "Validate and build", run: "bash devops/check.sh" },
            {
              name: "Verify packed entry and retain context",
              run: 'bash devops/verify-package-context.sh "$RUNNER_TEMP/context"',
            },
            {
              name: "Build one image",
              run: 'bash devops/build-image.sh "$RUNNER_TEMP/context" "$RUNNER_TEMP/image.tar" "$RUNNER_TEMP/buildx-v0.33.0"',
            },
            {
              name: "Bootstrap verified regctl",
              run: 'bash devops/prepare/bootstrap-regctl.sh "$RUNNER_TEMP/regctl"',
            },
            {
              name: "Smoke original image",
              id: "image",
              env: { SOURCE: "${{ github.sha }}" },
              run: 'bash devops/inspect-image.sh "$RUNNER_TEMP/image.tar" "$RUNNER_TEMP/layout" "$SOURCE" "$RUNNER_TEMP/regctl/regctl"',
            },
            {
              uses: "actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9",
              id: "upload",
              with: {
                name: "image-${{ github.run_id }}-${{ github.run_attempt }}",
                path: "${{ runner.temp }}/image.tar",
                "if-no-files-found": "error",
                "compression-level": 0,
                "retention-days": 1,
              },
            },
          ],
        },
        publish: {
          needs: "check",
          if: "github.event_name == 'push' && github.ref == 'refs/heads/main' && needs.check.result == 'success'",
          "runs-on": "ubuntu-24.04",
          environment: "dockerhub",
          permissions: { actions: "read" },
          concurrency: {
            group: "publication-dockerhub-agent-gateway",
            "cancel-in-progress": false,
          },
          steps: [
            {
              name: "Prepare trusted publisher and checked artifact",
              uses: "$/devops/prepare",
              with: { "artifact-id": "${{ needs.check.outputs.artifact_id }}" },
              env: {
                EVENT: "${{ github.event_name }}",
                REF: "${{ github.ref }}",
                RESULT: "${{ needs.check.result }}",
                SOURCE: "${{ needs.check.outputs.source }}",
                EXPECTED_SOURCE: "${{ github.sha }}",
                RUN: "${{ needs.check.outputs.run }}",
                EXPECTED_RUN: "${{ github.run_id }}",
                ATTEMPT: "${{ needs.check.outputs.attempt }}",
                EXPECTED_ATTEMPT: "${{ github.run_attempt }}",
                ARTIFACT: "${{ needs.check.outputs.artifact_id }}",
                CHECKSUM: "${{ needs.check.outputs.checksum }}",
                MANIFEST: "${{ needs.check.outputs.manifest }}",
              },
            },
            {
              name: "Publish verified identity",
              uses: "$/devops/publish",
              env: {
                DOCKERHUB_USERNAME: "${{ secrets.DOCKERHUB_USERNAME }}",
                DOCKERHUB_TOKEN: "${{ secrets.DOCKERHUB_TOKEN }}",
                SOURCE: "${{ github.sha }}",
                MANIFEST: "${{ needs.check.outputs.manifest }}",
              },
            },
          ],
        },
      },
    },
  },
  {
    path: "devops/prepare/action.yml",
    expected: {
      name: "Prepare verified gateway image",
      description: "Validate producer binding and import the checked OCI archive as data",
      inputs: { "artifact-id": { description: "Current producer artifact ID", required: true } },
      runs: {
        using: "composite",
        steps: [
          {
            name: "Validate producer binding",
            shell: "bash",
            "working-directory": "/",
            run: '/usr/bin/bash "$GITHUB_ACTION_PATH/binding.sh"',
          },
          {
            name: "Bootstrap verified regctl",
            shell: "bash",
            "working-directory": "/",
            run: '/usr/bin/bash "$GITHUB_ACTION_PATH/bootstrap-regctl.sh" "$RUNNER_TEMP/regctl"',
          },
          {
            name: "Download exact artifact",
            uses: "actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333",
            with: {
              "artifact-ids": "${{ inputs.artifact-id }}",
              path: "${{ runner.temp }}/incoming",
              "merge-multiple": true,
            },
          },
          {
            name: "Verify original archive",
            shell: "bash",
            "working-directory": "/",
            run: '/usr/bin/bash "$GITHUB_ACTION_PATH/archive.sh"',
          },
        ],
      },
    },
  },
  {
    path: "devops/publish/action.yml",
    expected: {
      name: "Publish verified gateway image",
      description: "Publish only the previously verified OCI identity",
      runs: {
        using: "composite",
        steps: [
          {
            name: "Publish and verify anonymous identity",
            shell: "bash",
            "working-directory": "/",
            run: '/usr/bin/python3 -I "$GITHUB_ACTION_PATH/registry.py"',
          },
        ],
      },
    },
  },
];

function verify(text: string, expected: unknown): void {
  const parsed: unknown = YAML.parse(text, { uniqueKeys: true });
  deepStrictEqual(parsed, expected);
}

test.each(contracts)("exact parsed metadata contract: $path", ({ path, expected }) => {
  verify(readFileSync(path, "utf8"), expected);
});

test.each([
  ["permissions: {}", "permissions: write-all"],
  ["branches: [main]", "branches: [main, topic]"],
  ["pull_request:", "pull_request:\n    paths: [devops/**]"],
  ["needs: check", "needs: check\n    env: {DOCKERHUB_TOKEN: early}"],
  ["environment: dockerhub", "environment: other"],
  ["cancel-in-progress: false", "cancel-in-progress: true"],
  ["needs.check.result == 'success'", "needs.check.result != 'failure'"],
  ["$/devops/prepare", "./devops/prepare"],
  ["$/devops/publish", "other/repo/devops/publish@main"],
  ["actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1", "actions/checkout@main"],
  ["bash devops/check.sh", "bash devops/check.sh && bash devops/check.sh"],
  ["bash devops/check.sh", "bash devops/other.sh"],
  ["steps:\n", "steps:\n      - uses: actions/checkout@main\n"],
  ["permissions: {}", "permissions: {}\npermissions: {}"],
])("reject workflow mutation %s", (before, after) => {
  const contract = contracts[0];
  if (!contract) throw new Error("Missing workflow contract");
  const text = readFileSync(contract.path, "utf8");
  expect(text).toContain(before);
  expect(() => verify(text.replace(before, after), contract.expected)).toThrow();
});

test.each([
  ["shell: bash", "shell: sh"],
  ["working-directory: /", "working-directory: ${{ runner.temp }}/incoming"],
  ['"$GITHUB_ACTION_PATH/archive.sh"', '"$RUNNER_TEMP/incoming/archive.sh"'],
  ["9000827ccba6bdab643e8b6fd33ac0654aef8333", "main"],
  ["required: true", "required: true\n    default: latest"],
  ["runs:", "env: {DOCKERHUB_TOKEN: early}\nruns:"],
])("reject composite mutation %s", (before, after) => {
  const contract = contracts[1];
  if (!contract) throw new Error("Missing prepare contract");
  const text = readFileSync(contract.path, "utf8");
  expect(text).toContain(before);
  expect(() => verify(text.replace(before, after), contract.expected)).toThrow();
});

function verifyHelpers(prepare: string, publish: string): void {
  for (const directory of [prepare, publish]) {
    expect(lstatSync(directory).isDirectory()).toBe(true);
  }
  expect(readdirSync(prepare).sort()).toEqual([
    "action.yml",
    "age.sh",
    "archive.sh",
    "binding.sh",
    "bootstrap-regctl.sh",
  ]);
  expect(readdirSync(publish).sort()).toEqual(["action.yml", "registry.py"]);
  for (const directory of [prepare, publish]) {
    for (const file of readdirSync(directory))
      expect(lstatSync(`${directory}/${file}`).isFile()).toBe(true);
  }
}

test("publisher actions use a closed regular-file helper set", () => {
  verifyHelpers("devops/prepare", "devops/publish");
});

test.each(["prepare", "publish"])("reject symlinked %s directory", (action) => {
  const root = mkdtempSync(join(tmpdir(), "delivery-helpers-"));
  try {
    const linked = join(root, action);
    symlinkSync(resolve("devops", action), linked, "dir");
    expect(() =>
      verifyHelpers(
        action === "prepare" ? linked : "devops/prepare",
        action === "publish" ? linked : "devops/publish",
      ),
    ).toThrow();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
