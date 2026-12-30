# Design

## Context

See [the proposal](proposal.md) for the review findings. The repository records `0.1.0` in both apps, the release manifest, `version.txt` and the changelog. The release workflow checks out the merge SHA and serializes publication by channel. The separate `finalize` job runs only after a successful stable promotion.

npm can accept a package or tag update while public clients still see the previous version. The [distribution contract](specs/system/release-distribution/spec.md) distinguishes successful npm writes from public availability.

## Goals / Non-Goals

**Goals**

- Keep release selection deterministic from the original merge and its parent.
- Keep the existing split between unprivileged verification, publication and release management. Reuse the current entry points and test fixtures.
- Preserve the existing publication flow for both channels during npm scans.

**Non-Goals**

- Changing supported install channels, version arithmetic, the release approval process, image platforms, rollback commands or the wire protocol.
- Combining unrelated scripts, changing credentials, deleting remote tags or environments, or republishing historical builds.

## Decisions

### 1. Use one validation path for both revisions

In `merge.ts`, read the required files directly from each Git revision. Remove the tree inventory and defaults for missing files. Require exactly the root component in the Release Please manifest. Make the release record mandatory in `select.ts` and reuse the existing changelog parser for both revisions. Validate each revision separately before comparing them. Preserve the checks for an unchanged base on ordinary merges and an approved, strictly increasing version on release merges.

Remove the `initial-version` override and its first-release fixture. Deriving a missing base from one app would conceal a damaged record. The existing distribution scenario for a canary in an empty registry still protects against accidentally creating `latest`. A registry can be empty even when Git has a recorded base. Keep that test and the previous-daemon compatibility check.

### 2. Give each channel a reusable npm staging tag

Pass `staging-stable` or `staging-canary` to `npm publish` for missing versions. Keep daemon-first upload order, verification of saved inputs, the four fixed-identifier checks, per-channel queues and ancestry checks on supported aliases. Reuse an existing npm version only when its source and integrity match. Leave the staging tag alone on reuse.

Remove the staging cleanup queue, its target assertions and the publisher's unused tag removal operation. One shared staging tag would let simultaneous stable and canary jobs overwrite each other. Per-commit tags require cleanup after an unpredictable scanning delay. The two reusable tags bound growth without another job.

Staging can point to an older or partially uploaded pair. A delayed upload can move it even when the subsequent promotion is skipped. Only supported aliases and fixed artifacts participate in release decisions. Ignore legacy `staging-<sha>` entries.

### 3. Accept successful npm writes on both channels

Keep the checks on existing versions and current tag targets before updating either channel. Use the exit status of `npm publish` and `npm dist-tag add` for new writes. Reading the new versions or tags back during scanning can make a successful publication look like a failure.

Verify the Docker digests after the updates. A successful stable promotion allows `finalize` to create the Git tag and GitHub Release even if public npm metadata is stale. If a command fails, keep the completed updates in the error report and retry the original run with its saved artifacts.

### 4. Pack the CI build once

Keep the canary stamp before the root `pnpm build`. In `pack.ts` pass `--ignore-scripts` to the filtered `pnpm pack` after adding the source SHA to the packaged manifest. Keep manifest restoration, offline installation, version and help checks. Both architecture jobs still consume those tarballs.

Removing `prepack` from the app manifests would also change local packaging. The CI-only flag produced byte-identical tarballs for both apps in the review's canary comparison. Compare both channels again during implementation.

### 5. Separate intermediate retention from recovery

In `verify.yml`, set `retention-days: 1` on `packages`, `amd64` and `arm64`. Keep the repository default on `release-<run-id>`, which contains both tarballs, OCI indexes, layers and the integrity manifest. Shortening every upload would also shorten the recovery window.

If verification stopped before saving a release and inputs expired, rerun all verification jobs for the original run. Once publication has begun, recovery requires the original saved release. Never substitute rebuilt bytes for a missing or expired published build.

## Risks / Trade-offs

- [A user installs a staging tag] → Explain its transient contents in `public-docs/releases.md` and keep installation examples on supported selectors.
- [npm shows different versions for the two packages] → Advise users to retry later or pin a known pair. Maintainers can check the public tags separately after scanning.
- [Old runs use the previous publisher] → Retain historical inputs and account for any new legacy tags during a separately authorized cleanup.

## Migration Plan

1. Validate both channels and failure recovery with simulated registries and local packaging. Confirm the committed stable base is complete.
2. Roll out through the usual PR checks. Observe the next ordinary merge and the next approved stable release. Check artifact retention and stable finalization. Inspect public npm tags after scanning.
3. Leave existing per-commit tags in place. Document a separate optional cleanup after outstanding runs finish, limited to reviewed legacy tags with matching source commits.
4. If the rollout fails, pause further promotions and preserve the original artifacts. Revert the affected workflow or scripts through a reviewed change. Keep existing versions and release history intact.
