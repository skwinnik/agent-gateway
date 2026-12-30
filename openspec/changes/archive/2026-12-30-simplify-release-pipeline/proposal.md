# Proposal

## Why

The first stable pair has shipped. The release workflow still handles an empty release history, builds each CLI twice and keeps duplicate images for the full recovery window. The review also found 11 leftover npm staging tags across the two packages and a gap in how the workflow confirms a stable release.

## What Changes

- Require consistent committed release metadata on both sides of each merge. Retire the one-time initial version exception.
- Reuse one npm staging tag per channel and package. Stop creating a new tag for every commit and relying on immediate cleanup.
- Confirm that both public npm `latest` tags resolve to the approved packages before announcing a stable release. Bound the wait and let a retry resume from the saved build.
- Pack the bundles already built in CI. Keep the offline install checks, both image platforms and the existing local packaging behavior.
- Keep intermediate packages and platform images for one day. Preserve the final release artifact for the existing recovery window.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `system/release-policy` requires a recorded stable base for both channels and a strictly newer version for each stable release.
- `system/release-distribution` limits staging tags and defines when public npm results permit stable finalization.

## Impact

Users keep the same install commands, exact versions, Docker tags and supported channels. People inspecting npm will see reusable staging tags. Update `public-docs/releases.md` to explain which tags to install and when a stable pair is announced.

Maintainers will update `scripts/release/`, the Release Please configuration, the verification workflow and `docs/releasing.md`. A slow npm scan can delay a stable announcement. A late retry before the final artifact exists may require a full verification run.

The change needs no new dependencies, permissions or environments. Existing npm tags, published versions and GitHub environments remain untouched by the migration.
