# Design

## Context

See `proposal.md` and `technical/gateway-image-delivery`. Examples and fixtures are synthetic only.

## Goals / Non-Goals

Deliver one tested gateway artifact through verified publication. Later work will build, inspect actual tarballs and publish selected packages to public npm; no npm release occurs now.

## Decisions

- Use Node 24 standard HTTP APIs in `apps/gateway` to keep the runtime minimal: port 8080, `GET /healthz` returns HTTP 200 and `ok`, and `GET /revision` returns HTTP 200 and the baked lowercase full 40-character Git SHA. Reject invalid baked revisions, ignore runtime revision overrides, return 404 elsewhere and terminate cleanly.
- Write failing tests first with `vite-plus/test`. Bootstrap Node 24 and pnpm 12.23.0 explicitly on empty runners; use frozen installation, strict 1440-minute minimum release age without exclusions, local Vite+, `vp pack`, and root check/test/build commands. Review immutable third-party pins and authoritative age of at least 24 hours before activation, including actions, bootstrap tools, builders and base images; packages retain lockfile integrity. Unknown age or mutable inputs block use.
- Validate the actual gateway package tarball against an explicit member allowlist including packed metadata. Assemble a fresh minimal scratch build context from only accepted package output and the Dockerfile. Build one linux/amd64 image with a pinned Node 24 base, without extra platforms or attestations. Smoke-test the real image endpoints and baked SHA; retain its original OCI archive so publication needs no rebuild.
- PRs and every main push run root checks, nonzero tests, build, package validation and real image smoke without path filters. Use minimal read permissions and nonpersistent checkout credentials. Upload one image archive; producer outputs bind its exact artifact ID, SHA-256 checksum, commit SHA and manifest digest to the current run and attempt.
- A fresh publisher with no checkout runs only after successful main-push checks. It downloads that exact artifact, verifies all bindings and uses established digest-preserving OCI tooling; it performs no project execution, package installation, image execution or rebuild. Failed, skipped, missing or stale producer results prevent publication; rerun the full workflow.
- Before the first push, externally configure and verify the `dockerhub` environment as main-only, excluding PR refs. Store `DOCKERHUB_TOKEN` and `DOCKERHUB_USERNAME` only there, with no fallback. Only the publish operation receives these values; temporary authentication is cleaned on every exit. Workflow conditions alone do not establish the external restriction.
- Publish only `DOCKERHUB_USERNAME/agent-gateway:sha-<full sha>` and verify the registry manifest digest against the producer digest. Serialize same-SHA attempts; accept an identical existing digest and fail on conflicts without overwrite. Use standard Actions dependencies and environment restrictions.

- Pass the config digest from the approved single OCI manifest into smoke. Before Docker execution, accept a classic image ID equal to that config digest; otherwise save the candidate local ID to a temporary Docker archive and hash the single manifest.json entry's referenced regular Config member bytes with Python tarfile. Reject missing, duplicate, ambiguous or mismatched content. Run only the verified local ID with --pull=never. Verify container identity by accepting the verified ID or approved config digest, accommodating both Docker stores.
- Hash the original OCI archive before import and smoke, verify it again before smoke and at artifact handoff, and publish that original checksum.
- Download official docker/buildx v0.33.0 linux-amd64, verify SHA-256 9426a15411f35f635afef3f5d3bae53155c3e30d26dee430cc968e13d34be49f before execution, and invoke create and build through its absolute verified path. Keep the pinned BuildKit image. Supplied independent verification records release publication at 2026-03-31T15:32:35Z and asset update at 2026-03-31T15:26:07Z; source: https://github.com/docker/buildx/releases/download/v0.33.0/buildx-v0.33.0.linux-amd64.
- Before first push, a Docker Hub administrator must configure and verify immutable tags matching ^sha-[0-9a-f]{40}$. Listing and concurrency cannot close the publication race; server-enforced immutability prevents overwrites.

## Risks / Trade-offs

- Archive transformation can change the digest → preserve the original archive and verify the registry digest.
- Local verification cannot establish external completion → keep setup and first-push Actions smoke and registry verification as separate unchecked tasks.

## Implementation Sequence

Complete the four local tasks with tests first. Use `write-public-docs` for publication instructions and verify them against implementation; generalize the final ledger section to publication only with later work to build, inspect actual tarballs and publish selected packages to public npm. Complete external environment setup before any first push, then verify live Actions smoke and registry publication. Failed publication remains incomplete; retry the full workflow after correction.
