# Tasks

## 1. Commit and pull request checks

- [x] 1.1 Add commitlint and its conventional preset at the root, include the TypeScript config in type checks and configure `prepare` to install Vite+ hooks without editing agent instructions. Verify `pnpm install --frozen-lockfile` and `pnpm exec vp hooks status` in a fresh clone with the 24-hour age policy intact.
- [x] 1.2 Add staged formatting and lint checks to `vite.config.ts` and `.vite-hooks/pre-commit`. Exercise `git hook run pre-commit` with clean, invalid and partially staged files in an isolated checkout and confirm unstaged edits stay out of the index.
- [x] 1.3 Add `.vite-hooks/commit-msg` using the shared commitlint rules. Exercise `git hook run commit-msg -- <file>` with scoped, unscoped, breaking and Release PR messages and verify malformed or unknown types fail.
- [x] 1.4 Add read-only PR title validation and project checks for new, edited, reopened and updated PRs. Verify valid and invalid titles, bot PRs and a failed build using event fixtures, without registry access.
- [x] 1.5 Start `docs/releasing.md` with hook setup, examples, the bump table and required GitHub settings. Check the examples against the validator and document how to preserve breaking changes through squash merge.

## 2. Package both CLIs and pin onboarding

- [x] 2.1 Make the gateway publishable with a `gateway` bin, a distribution allowlist and `--version`. Pack both apps from the workspace root and verify only those two packages are public, both tarballs run `--help` and `--version` in clean installs, and neither needs the private protocol package at runtime.
- [x] 2.2 Pin commands issued in `apps/gateway/src/admin.ts` to the server's manifest version. Extend `admin.spec.ts` for both commands and modes, stable and canary versions, shell quoting, replacement identity and absence of permanent credentials.
- [x] 2.3 Verify the daemon reports the same package version in `daemon.register` and on the CLI. Cover prerelease versions in the colocated runtime and protocol tests and assert the unchanged `agent-gateway.v1` handshake.
- [x] 2.4 Use the public-docs skill to update `public-docs/daemon-setup.md` with published gateway commands and exact daemon pins. Check both launch modes against packaged CLI output, including a newer admin client talking to an older server.

## 3. Build and verify container images

- [x] 3.1 Build both non-root images for `linux/amd64` and `linux/arm64` from the tested tarball contents. Inspect each platform's image configuration, compare bundled files against the tarballs and run help and version checks through the entrypoints.
- [x] 3.2 Add a TypeScript smoke test with disposable TLS and state volumes. Exercise gateway administration, daemon enrollment, registration, termination and replacement. Verify the same ID reconnects and logs omit secrets.
- [x] 3.3 Exercise a previous stable daemon with the candidate gateway using saved credentials. Verify the compatibility check runs when a stable version exists and reports an explicit skip on bootstrap only.
- [x] 3.4 Use the public-docs skill to update `public-docs/daemon-setup.md` with image entrypoints, TLS mounts, listener binding, same-user admin commands, persistent volumes and foreground daemon use. Run the examples against local images and verify both services retain state.

## 4. Select versions and release channels

- [x] 4.1 Configure Release Please for one root component, a shared changelog, both app versions and PR-only operation. Rehearse a gateway-only fix followed by a feature and verify one PR updates both versions without tagging or publishing.
- [x] 4.2 Cover the release policy with fixtures for maintenance-only changes, patches including performance and reverts, features, breaking markers and footers, first release and explicit 1.0.0. Verify the proposed version and changelog for each history.
- [x] 4.3 Implement merge classification and canary version selection in a private TypeScript package with colocated `.spec.ts` tests. Cover ordinary merges, a verified release merge, a spoofed title, inconsistent metadata, label changes, two rapid merges, the registration length limit and retry identity.
- [x] 4.4 Wire a single `main` entry point to verify the merged message and source SHA, refresh the Release PR and stamp canary versions before building. Verify a Release PR merge takes only the stable path and ordinary builds leave tracked source versions unchanged outside CI.
- [x] 4.5 Document the first-release override, Release PR review, bot permissions, channel selection and retry identity in `docs/releasing.md`. Check the example versions against the fixtures.

## 5. Publish and recover

- [x] 5.1 Gate publication on the complete checks for the event SHA. Save both tarballs, OCI layouts and the release manifest with integrity values and digests. Verify a failed smoke test prevents all uploads and retries retrieve the same inputs.
- [x] 5.2 Limit npm and Docker Hub credentials to trusted publication jobs and parameterize the Docker namespace. Verify missing configuration fails before writes and PR jobs, artifacts, images and logs contain no publishing credentials.
- [x] 5.3 Upload the daemon and gateway tarballs under temporary tags and the multi-platform indexes under fixed tags. Against disposable registries, verify public package access, digest comparisons, a skipped matching upload and refusal to overwrite a conflict.
- [x] 5.4 Serialize channel updates and check commit ancestry and tag targets before promotion. Verify first-canary behavior, exact and minor stable tags, channel isolation, temporary tag cleanup, partial promotion recovery and out-of-order canary completion.
- [x] 5.5 Finalize one Git tag and GitHub Release from the verified stable SHA and approved notes, update Release Please labels and refresh pending work. Simulate an interrupted finalization and verify a retry creates no duplicates and includes later merges in the next PR.
- [x] 5.6 Use the public-docs skill to add `public-docs/releases.md` and link it from `public-docs/overview.md`. Verify examples for both registries, `latest`, `canary`, exact pins, Docker commit tags and the effect on already installed services against the release manifest.
- [x] 5.7 Complete `docs/releasing.md` with namespace and credential setup, verification, retry, conflict handling and rollback. Rehearse a failed Docker upload after npm succeeds and a rollback using fixed versions and digests in disposable registries.

## 6. End-to-end verification

- [x] 6.1 Rehearse an ordinary merge followed by a Release PR merge with isolated registry and GitHub test targets. Verify four matching artifacts per merge, one stable GitHub Release, no duplicate canary and a working pinned setup command after the channels advance.
- [x] 6.2 Run `pnpm install --frozen-lockfile`, `pnpm check`, `pnpm test`, `pnpm build` and `pnpm exec openspec validate release-automation --strict` from the root and resolve failures.
