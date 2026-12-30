# Design

## Context

Both apps are at `0.1.0` and bundle the private protocol, `ws` and `zod` with Vite+. The daemon already ships an executable, reports its manifest version during registration and copies its bundle for service use. The gateway is private, serves TLS on loopback by default and generates unversioned commands in its admin server. The repository has no release tags locally, project hooks, Dockerfiles or Actions workflows.

## Goals / Non-Goals

**Goals**

- Give every publication a single source commit, version and verifiable set of artifacts.
- Make the maintainer's stable release decision visible in one reviewable diff.
- Let contributors check the same message format locally and on GitHub.

**Non-Goals**

- Updating installed services, deploying a gateway, or changing the WSS protocol, credentials or service lifecycle.
- Publishing the protocol, maintaining independent release lines or introducing additional user-facing channels.

## Decisions

### 1. Validate the message that reaches main

Use the existing [Vite+ hook dispatcher](https://viteplus.dev/guide/commit-hooks) to avoid adding a second hook manager. Root `prepare` runs `vp config --no-agent` on install. Keep only the project hooks in Git. Delegate `.vite-hooks/pre-commit` to `pnpm exec vp staged` with staged format and lint checks and `.vite-hooks/commit-msg` to `pnpm exec commitlint --edit "$1"`. Git supplies the message file at this latter stage. Keep the rules in `commitlint.config.ts` using `@commitlint/config-conventional` and the types in [release policy](specs/system/release-policy/spec.md).

Require the same title validation on PR open, edit, reopen and synchronize, including bot PRs. Pass titles as data. Use a required read-only CI check and [squash merging](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/configuring-commit-squashing-for-pull-requests) with the PR title and description. Carry breaking footers into the description or put `!` in the title. Validate the resulting commit before publication. This avoids turning intermediate fixes into separate changelog entries. Protect `main` against direct pushes. Document these settings as administrator steps.

### 2. Maintain one Release PR at the repository root

Configure [Release Please](https://github.com/googleapis/release-please/blob/main/docs/manifest-releaser.md) in manifest mode with one component at `.`, a simple version file, one `CHANGELOG.md` and unprefixed product tags `vX.Y.Z`. Use [JSON extra files](https://github.com/googleapis/release-please/blob/main/docs/customizing.md) to update `$.version` in both app manifests. Separate components could omit the untouched app from a release.

Enable `bump-minor-pre-major`, keep features minor and configure visible sections for features, fixes, performance and reverts. Preserve breaking changes regardless of type. Review explicit version overrides such as `Release-As: 1.0.0` in the PR. Keep the release branch current with `main` before approval.

Run Release Please in PR-only mode (`skip-github-release`). The publisher owns the tag, GitHub Release and transition from `autorelease: pending` to `autorelease: tagged` after verification. Refresh the Release PR against current `main` after finalization so merges during publishing are included next time. Use a repository-scoped GitHub App token for unattended [bot PR checks](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow), or document the workflow approval needed with the built-in token.

### 3. Classify each main push once

Use one Actions entry point for `push` to `main`. Separate independent stable and canary triggers could both claim the release merge. Share read-only verification with PR CI. Pin every checkout and build to the event SHA. Keep decision logic in a private TypeScript workspace package with colocated tests.

| Event                          | Version source                                    | Outcome                                   |
| ------------------------------ | ------------------------------------------------- | ----------------------------------------- |
| Pull request                   | Proposed source tree                              | Checks only                               |
| Ordinary merge, including docs | Committed app base plus one patch and `-canary.N` | Publish canary and refresh the Release PR |
| Verified Release PR merge      | Merged release manifest and both apps             | Publish stable only                       |
| Retry                          | Original SHA, channel, version and artifacts      | Reconcile incomplete steps                |

Match the merged PR to the exact event SHA, expected bot and same-repository release branch. Validate the release record, version file, app versions, changelog and approved diff. A title alone cannot authorize a stable release. Fail closed on missing PR metadata, an unexpected version change or an inconsistent release. Classification must still work after labels change on a retry.

Use the publishing workflow's [run number](https://docs.github.com/en/actions/reference/workflows-and-actions/variables) for `N`, which survives reruns. For a committed base of `0.2.0`, run 42 builds `0.2.1-canary.42` even if a pending feature proposes `0.3.0`. Stamp both manifests only in the build checkout before bundling. Record the full source SHA and version for each artifact. Reject a version exceeding the registration limit of 64 characters.

### 4. Pack once and test what users install

Keep the root and shared packages private. Give `@agent-gateway/gateway` a single `gateway` executable at `dist/index.mjs`, a distribution allowlist and `--version`. Keep `agent-gateway-daemon` unchanged. Read the gateway package version on the server that issues the token, even when a different admin client connects. Apply the [onboarding delta](specs/domain/daemon-onboarding/spec.md) without changing quoting or loading mutable registry metadata.

Use Node.js 24 and the pinned pnpm from the root with a frozen lockfile and the existing 24-hour age policy. Run `pnpm check`, `pnpm test` and `pnpm build`. Pack only the two apps. Account for the daemon's current `prepack` rebuild by making the tested tarballs the final inputs to both formats. Publish those files directly with public access and lifecycle scripts disabled.

Build the two images from their respective tarball contents on standard Linux AMD64 and ARM64 runners. Pin the Node base image by multi-platform digest. Use non-root exec-form entrypoints and owner-only writable state under `/home/node/.agent-gateway-server` or `/home/node/.agent-gateway`. Mount TLS files at runtime, bind explicitly with `--host 0.0.0.0` for container networking and run gateway admin commands inside the same container as the serving account. Run the daemon in foreground mode.

Smoke-test clean tarball installs and both architectures, including help, versions, bundle equality and persistence. Exercise enrollment, registration, shutdown and reconnection with temporary TLS material and disposable credentials. Test a previous stable daemon against the candidate gateway when a previous release exists, recording the bootstrap skip otherwise. Product versions do not change `agent-gateway.v1`.

### 5. Separate upload from promotion

Use the [distribution contract](specs/system/release-distribution/spec.md) for all tags. Reserve registry credentials for trusted publishing jobs on `main`. Keep the Docker Hub namespace configurable. Pass only tested files and metadata to publication jobs, with no secrets in PRs, bundles, image layers or logs.

1. Save the two tarballs, OCI image layouts and a manifest of SHA, version, channel, npm integrity values and image digests before uploads. Retain the original inputs for retries.
2. Upload the exact daemon package before the gateway package so the pinned command can resolve. Use temporary per-run npm tags, never the default tag. Publish multi-platform indexes under fixed Docker version or `sha-<full-commit>` tags. Compare registry integrity and digests before reusing a matching artifact. Treat conflicts as errors.
3. After verifying all four artifacts, serialize promotion per channel using [queued concurrency](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency) with `queue: max`. Compare current tag targets against source ancestry and stable versions inside the queue. Completion order alone cannot establish freshness. Skip superseded promotions and repair partial ones without reversing newer tags.
4. Update and read back the selected npm and Docker aliases, then remove temporary npm tags. For stable releases only, create or verify the Git tag on the original SHA, publish the reviewed notes once and reconcile Release Please labels. Never infer completion from a tag alone.

## Risks / Trade-offs

- Partial visibility across registries → Fixed artifacts can appear before aliases converge. Record completed writes, withhold the stable announcement and rerun the original publication.
- Lost build inputs → If an upload already exists, require proof of identical content before continuing. Never reuse a conflicting version. Issue a corrective release if needed.
- Local hook bypass or edited squash subjects → Require PR checks and recheck the actual merged message. Keep the bot's generated title compatible with the same rules.
- Stale channel pointers → Compare every alias during recovery. Stop on unknown provenance and report the affected registry, tag and commit.

## Migration Plan

1. Land hooks, package changes and read-only CI. Document and verify required checks, squash settings, bot permissions, registry write access and the configured Docker namespace before enabling publication.
2. Rehearse both channels and failure recovery against disposable registries. Check existing Git tags, npm versions and Docker tags. Assuming no prior release, propose the existing `0.1.0` as the first stable version using a one-time Release Please override. Do not invent a previous release or overwrite an occupied version.
3. Enable publishing for verified merges. Verify the first canary independently, then review and merge the first Release PR when ready.
4. To roll back, pause publishing, restore the last verified channel targets by exact version and digest, verify them and issue a corrective release. Preserve fixed versions and tags. Existing hosts retain their staged runtime and identity.
