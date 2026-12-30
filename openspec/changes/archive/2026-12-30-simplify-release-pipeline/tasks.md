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

## 3. Preserve publication during npm scans

- [x] 3.1 Keep both channels independent of public npm visibility after successful writes. Test delayed package metadata and stale tags for stable and canary in `promote.spec.ts`.
- [x] 3.2 Verify that a failed npm tag command stops promotion, retries reject conflicting source commits or integrity values, and superseded releases leave newer tags in place.
- [x] 3.3 Check that `release.yml` requires successful stable promotion for finalization. Document the timing of GitHub Releases and public npm availability in `docs/releasing.md` and `public-docs/releases.md`.

## 4. Remove duplicate builds and shorten intermediate retention

- [x] 4.1 Add `--ignore-scripts` to the filtered CI pack command in `pack.ts` after the root build. Compare both tarballs with the original packaging path on identical stable and canary inputs in isolated workspaces. Verify byte equality, source SHA, offline installation, help and version output. Confirm that direct local packing still runs `prepack`.
- [x] 4.2 Set one-day retention on the package and platform uploads in `.github/workflows/verify.yml`. Verify that `release-<run-id>` retains the repository default and that publication can use that artifact alone with the intermediate files absent.
- [x] 4.3 Document retention and retry choices in `docs/releasing.md`. Check the instructions against a verification failure before saving and a publication failure after saving. Preserve the stop condition for lost original publication inputs.

## 5. Verify the complete workflow

- [x] 5.1 Run `pnpm check`, `pnpm test` and `pnpm build` from the root. Confirm that both release channels, cross-channel protection, partial recovery, credentials and Release Please tests pass.
- [x] 5.2 Check the read-only verification workflow for both Linux architectures. Verify that it consumes the tested tarballs, exercises enrollment and previous-daemon reconnection, and keeps registry writes and credentials outside PR jobs.
