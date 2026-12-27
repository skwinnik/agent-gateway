# Proposal

## Why

Establish a minimal, repeatable gateway release ending in verified Docker Hub publication.

## What Changes

- Build a real Node 24 gateway with health and baked revision endpoints.
- Bind smoke execution to the approved OCI config and unchanged archive bytes; checksum-pin standalone Buildx.
- Test, package and smoke-test one linux/amd64 image, then publish the same artifact from a fresh main-push publisher.
- Allow Docker Hub to create the repository on the first real image push using ordinary registry pull,push access, as documented in [Docker Hub settings](https://docs.docker.com/docker-hub/settings/). Require no management/admin access, repository precreation, dummy image or immutable-tag prerequisite.
- Serialize publishers across commits without cancelling active publication. Target only `sha-<full sha>`; reject known digest conflicts and accept identical digests idempotently. Distinguish authenticated 404 `NAME_UNKNOWN`, successful empty repositories and unavailable registry state; fail closed on other errors or malformed data.
- Require the checked digest after copy and credential-free anonymous manifest readback for both new publication and identical-tag success. Consume the image by immutable digest, suppress usernames, raw errors and secrets, and acknowledge the external-writer race; server-side immutable tags are optional.
- Generalize the final ledger section to publication only; schedule later builds, inspection of actual package tarballs and publication of selected packages to public npm.

## Capabilities

### New Capabilities

- `technical/gateway-image-delivery`: Gateway build, artifact handoff and verified publication.

### Modified Capabilities

None.

## Impact

Implementation will affect gateway tooling, packaging, Actions, publication documentation and the final ledger section. The main-only `dockerhub` environment with only the two required secrets and no fallback is independently verified. Publisher reconciliation, synthetic tests, documentation and ledger corrections remain pending, as does live verification. No npm release.
