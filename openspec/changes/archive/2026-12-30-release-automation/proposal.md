# Proposal

## Why

Operators currently need a repository build to start the gateway, and a copied daemon command can resolve to a different release by the time it runs. Maintainers need a way to distribute a tested pair after each merge and choose when to make that pair the stable release.

## What Changes

- Check staged files and Conventional Commit messages locally. Require a conventional PR title and passing checks before squash merge so the commit on `main` describes the change users receive.
- Maintain one Release PR with the proposed product version and changelog for both applications. Merging it publishes a stable release to `latest` and creates one GitHub Release.
- Publish each other verified merge to `main` as a uniquely versioned `canary`, including changes to only one application. Keep canary versions out of the committed manifests and stable release history.
- Ship both applications as public npm CLIs and Docker Hub images for `linux/amd64` and `linux/arm64`. Keep the shared protocol private and its wire version independent.
- Pin the daemon version in commands from `create` and `reconnect` to the running gateway's exact version, including canaries.
- Verify the four artifacts before promoting either channel. Resume interrupted publications without replacing existing versions or rolling a channel back.

## Capabilities

### New Capabilities

- `system/release-policy` — Commit and merge checks, shared version selection, Release PR approval and channel selection.
- `system/release-distribution` — Installable packages, multi-platform images, publication checks, channel tags and recovery.

### Modified Capabilities

- `domain/daemon-onboarding` — Operators receive a command for the daemon build paired with the running gateway, both for new hosts and for replacements.

## Impact

Operators can run `@agent-gateway/gateway` and `@agent-gateway/daemon` through npm or Docker without a checkout. Scripts that match the old unversioned command text will see an explicit package version. Existing services keep their installed runtime and credentials.

Contributors gain local hooks and PR checks. Maintainers review a single release diff and can retry a partial publication. The change affects both app manifests, gateway CLI and command generation, root development tooling, GitHub Actions and merge settings, container packaging and access to both registries.

Update `public-docs/overview.md` and `public-docs/daemon-setup.md`. Add `public-docs/releases.md` for choosing channels, pinning versions and running published artifacts, and `docs/releasing.md` for contributors and maintainers.
