# Proposal

## Why

Establish a minimal, repeatable gateway release ending in verified Docker Hub publication.

## What Changes

- Build a real Node 24 gateway with health and baked revision endpoints.
- Bind smoke execution to the approved OCI config and unchanged archive bytes; checksum-pin standalone Buildx and require Docker Hub immutable SHA tags before first push.
- Test, package and smoke-test one linux/amd64 image, then publish the same artifact from a fresh main-push publisher.
- Generalize the final ledger section to publication only; schedule later builds, inspection of actual package tarballs and publication of selected packages to public npm.

## Capabilities

### New Capabilities

- `technical/gateway-image-delivery`: Gateway build, artifact handoff and verified publication.

### Modified Capabilities

None.

## Impact

Implementation will affect gateway tooling, packaging, Actions, publication documentation and the final ledger section. External setup and live verification remain pending. No npm release.
