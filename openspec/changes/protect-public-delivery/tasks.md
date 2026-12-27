# Tasks

Use synthetic fixtures; write failing tests before implementation.

## 1. Local implementation

- [x] 1.1 Configure Node 24, pnpm 12.23.0, frozen installation, strict 1440-minute age without exclusions and reviewed 24-hour immutable third-party pins. Verify empty-runner bootstrap, age failures and root commands; document build prerequisites.
- [x] 1.2 Implement the real `apps/gateway` with `vp pack`. Test port 8080, exact `ok` health, baked lowercase full SHA, invalid revisions, ignored overrides, 404 and clean termination using `vite-plus/test`; verify root check/test/build.
- [x] 1.3 Add actual package allowlist validation, minimal scratch context, one linux/amd64 image and real endpoint smoke. Test package mismatches, approved config matching before Docker run for classic and containerd stores, swapped config rejection, checksum-pinned standalone Buildx and archive checksum continuity before smoke and handoff; verify one original OCI artifact and expected manifest digest. Document packaging and publication inputs.
- [x] 1.4 Add PR/every-main-push checks and the fresh no-checkout main-only publisher with exact artifact bindings and publish-operation-only environment values. Test event, missing/skipped/stale result, checksum and digest failures plus success. Use `write-public-docs` for publication instructions, verify against implementation, and generalize the final ledger section to publication only with later builds, actual tarball inspection and selected public npm publication. Run `pnpm check`, `pnpm test` and `pnpm build`.

Daemonless local OCI transfer validation passed; real Docker smoke remains pending.

## 2. External setup before first push

- [ ] 2.1 Externally configure and verify `dockerhub` as main-only, excluding PR refs, with only `DOCKERHUB_TOKEN` and `DOCKERHUB_USERNAME` and no fallback. Verify restrictions outside workflow conditions before the first push; a Docker Hub administrator must also configure and verify immutable tags matching `^sha-[0-9a-f]{40}$` before the first push. Listing and concurrency cannot close the race; never overwrite. Pending setup blocks that push.

## 3. First-push verification

- [ ] 3.1 After local work and external setup, verify first-push live Actions checks and real image smoke, then publication to `DOCKERHUB_USERNAME/agent-gateway:sha-<full sha>` with the same artifact checksum and matching registry digest. Verify the PR path cannot publish. Keep this task unchecked until live results pass; no npm release.
