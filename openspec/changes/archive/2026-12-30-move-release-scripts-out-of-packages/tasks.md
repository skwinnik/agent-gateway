# Tasks

## 1. Move release tooling to the repository root

- [x] 1.1 Move all TypeScript files and colocated tests from `packages/release/src/` to `scripts/release/`. Remove the old package manifest and TypeScript configuration. Confirm the new directory contains all 19 TypeScript files and no package manifest.
- [x] 1.2 Move `release-please`, `semver` and `@types/semver` to root `devDependencies` and regenerate `pnpm-lock.yaml` with the existing release age policy. Verify `pnpm install --frozen-lockfile` succeeds and `pnpm list -r --depth -1` shows only the root, gateway, daemon and protocol.
- [x] 1.3 Include the moved files in the root TypeScript project, allow explicit `.ts` imports and extend Vite+ test discovery. Run `pnpm check` and `pnpm test`. Confirm the credentials, finalize, promote, proposal and select suites all run.
- [x] 1.4 Update `AGENTS.md` to reserve `apps/` and `packages/` for application components. Check that the instructions direct release and deployment scripts to `scripts/` outside the workspace package globs.

## 2. Update and verify workflow entry points

- [x] 2.1 Update the five script paths in `.github/workflows/verify.yml` and four in `.github/workflows/release.yml`. Confirm all nine paths resolve and the workflow diff preserves arguments, environment, permissions and install steps.
- [x] 2.2 Verify that `images.ts`, `smoke.ts` and `artifacts.ts` only need built-ins and local files at runtime by checking their runtime import chains without workspace dependencies.
- [x] 2.3 Run `pnpm build` and `node scripts/release/pack.ts <temporary-directory>` from the root. Confirm the offline CLI checks pass and the output contains only `gateway.tgz` and `daemon.tgz`.
