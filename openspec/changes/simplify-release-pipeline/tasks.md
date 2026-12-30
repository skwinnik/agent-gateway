# Tasks

## 1. Require an existing stable base

- [x] 1.1 Simplify revision reads in `scripts/release/merge.ts` and validation in `select.ts`. Test both revisions with missing files, an empty or extra manifest component, mismatched versions, missing notes and a stale changelog. Verify that selection fails before publication.
- [x] 1.2 Remove the initial-version exception in selection and `release-please-config.json`. Update `select.spec.ts` and `proposal.spec.ts` to cover equal and lower versions, valid bumps, canary numbering, retry identity and the explicit 1.0 transition. Run `pnpm test scripts/release/select.spec.ts scripts/release/proposal.spec.ts`.
- [x] 1.3 Update `docs/releasing.md` to replace initial setup instructions for an empty history with the required metadata checks. Verify that its example matches the committed release record and that the previous-daemon check remains documented.

## 2. Reuse npm staging tags

- [x] 2.1 Update `registry.ts` and `registry.spec.ts` to use `staging-stable` and `staging-canary`. Check the actual publish arguments for both packages and verify that no per-commit tag or tag removal command is emitted.
- [x] 2.2 Remove staging cleanup and staging target assumptions from `promote.ts`. Exercise consecutive uploads, missing and stale staging tags, legacy tags, an empty registry, superseded runs and interrupted promotions in `promote.spec.ts`. Verify that fixed content and supported channel ordering remain protected.
- [x] 2.3 Update `docs/releasing.md` with retry and optional legacy cleanup guidance. Verify that recovery uses exact versions, sources and digests and that cleanup excludes reusable tags, unrelated tags and active runs.
- [x] 2.4 Use the `public-docs` skill to update `public-docs/releases.md`. Explain that staging tags can refer to an incomplete pair. Check that install examples use only supported channels or pinned builds.

## 3. Confirm stable visibility before finalization

- [x] 3.1 Add bounded public npm reads in `registry.ts`. Test success, missing metadata, transient HTTP and network errors, permanent failures and a stalled request with mocked fetch and timers in `registry.spec.ts`.
- [x] 3.2 Gate successful stable promotion in `promote.ts` on both public targets matching the saved version, commit and per-package integrity in the same round. Replace stable write-only success expectations in `promote.spec.ts` with delayed visibility and conflict cases. Verify that canaries and superseded releases skip this wait.
- [x] 3.3 Test the shared five-minute deadline with a controllable clock. Confirm that pending reads never repeat writes, failures identify unconfirmed packages and completed updates, and a retry with matching aliases rechecks both packages without reuploading.
- [x] 3.4 Verify the boundary between `publish.ts`, `release.yml` and `finalize.ts` using simulated registry and GitHub responses. Confirm that timeout produces no successful promotion, Git tag, GitHub Release or label changes and that recovery finalizes exactly once.
- [x] 3.5 Update `docs/releasing.md` with the confirmation deadline, failure diagnostics and original-run recovery. Use the `public-docs` skill to explain stable announcement timing in `public-docs/releases.md`. Check that both guides distinguish accepted uploads from publicly confirmed stable releases.

## 4. Remove duplicate builds and shorten intermediate retention

- [x] 4.1 Add `--ignore-scripts` to the filtered CI pack command in `pack.ts` after the root build. Compare both tarballs with the original packaging path on identical stable and canary inputs in isolated workspaces. Verify byte equality, source SHA, offline installation, help and version output. Confirm that direct local packing still runs `prepack`.
- [x] 4.2 Set one-day retention on the package and platform uploads in `.github/workflows/verify.yml`. Verify that `release-<run-id>` retains the repository default and that publication can use that artifact alone with the intermediate files absent.
- [x] 4.3 Document retention and retry choices in `docs/releasing.md`. Check the instructions against a verification failure before saving and a publication failure after saving. Preserve the stop condition for lost original publication inputs.

## 5. Verify the complete workflow

- [x] 5.1 Run `pnpm check`, `pnpm test` and `pnpm build` from the root. Confirm that both release channels, cross-channel protection, partial recovery, credentials and Release Please tests pass.
- [x] 5.2 Check the read-only verification workflow for both Linux architectures. Verify that it consumes the tested tarballs, exercises enrollment and previous-daemon reconnection, and keeps registry writes and credentials outside PR jobs.
