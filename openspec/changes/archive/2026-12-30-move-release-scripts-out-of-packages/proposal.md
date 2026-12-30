# Proposal

## Why

The private `@agent-gateway/release` package makes release automation appear alongside the gateway, daemon and shared protocol in the pnpm workspace. Reserve `apps/` and `packages/` for application components and keep release and deployment scripts outside both trees.

## What Changes

- Move the TypeScript release scripts, helpers and colocated tests to `scripts/release/`. Remove the release workspace package without creating another package.
- Manage release dependencies, type checking and test discovery at the repository root.
- Update GitHub Actions to use the relocated scripts and record the directory convention in the workspace instructions.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None. This refactor preserves the requirements of `system/release-policy` and `system/release-distribution`.

## Impact

Contributors will find the release scripts under `scripts/release/` and run the same root checks. The change affects the workspace inventory, root development dependencies and lockfile, TypeScript and Vite+ configuration, and the verification and release workflows. Operators receive the same npm packages and Docker images through the same channels.
