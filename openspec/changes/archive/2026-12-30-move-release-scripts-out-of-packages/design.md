# Design

## Context

GitHub Actions runs nine TypeScript entry points directly with Node.js 24 from the repository root. The release package supplies three development dependencies and a TypeScript configuration for explicit `.ts` imports. Vite+ discovers its five test files through the `packages/*/src/**/*.spec.ts` pattern.

## Goals / Non-Goals

Keep the scripts runnable from the root with the same arguments and environment. Preserve the existing checks for release code and both applications. Leave version selection, publication permissions, artifact contents and retry behavior unchanged.

## Decisions

### Keep release automation under the root project

Move the contents of `packages/release/src/` together into `scripts/release/` to preserve sibling imports. The root already declares ESM. A separate manifest or a new workspace glob would recreate the package boundary that prompted this change. Keep the existing pnpm workspace globs and document the distinction between product code and repository scripts in `AGENTS.md`.

Move `release-please`, `semver` and `@types/semver` to root development dependencies with their existing ranges. Regenerate the lockfile with pnpm and remove the release importer. The application manifests and shared protocol need no changes.

### Use the existing root checks

Include `scripts/release/**/*.ts` in the root `tsconfig.json` and enable `allowImportingTsExtensions` there. The root inherits `noEmit` from the base configuration. Keeping the option in the root project leaves application compiler settings unchanged. Extend Vite+ test discovery with `scripts/release/**/*.spec.ts` so the same command runs all suites.

### Preserve direct execution in CI

Change only the script paths in `.github/workflows/verify.yml` and `.github/workflows/release.yml`. Keep direct Node invocations because the image and artifact jobs run without a workspace install. The runtime imports of `images.ts`, `smoke.ts` and `artifacts.ts` must continue to resolve from Node built-ins and local files alone.

## Risks / Trade-offs

- A green test run could silently omit the moved tests → Confirm that the root test report includes all five release suites.
- A stale workflow path could fail only during publication → Check all nine entry points against the new tree and exercise packaging locally without publishing.

## Migration Plan

Land the move, root configuration, lockfile and workflow paths together so each checkout uses matching scripts. Revert them together if verification fails. No registry or deployment migration is required.
