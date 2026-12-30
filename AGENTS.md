# Workspace

## Language

Use English for all repository content and commit messages, regardless of
the conversation language. This includes documentation, OpenSpec artifacts,
file names, identifiers, comments, test descriptions, and user-facing text.

Write applications, CLIs, shared packages, tests, helper scripts, and
configuration written as code in TypeScript. JavaScript is allowed only
as generated build output.

## Tooling

Use pnpm from the repository root. Keep the 24-hour minimum release age in effect.

Reserve `apps/*` for applications and `packages/*` for shared application code.
Keep release and deployment scripts under `scripts/` outside the workspace
package globs. Manage their dependencies in the root `devDependencies`.

Use the local Vite+ CLI via `pnpm exec vp`. Run `pnpm check` for formatting,
linting and type checks, and `pnpm test` for tests. Import test APIs from
`vite-plus/test`. Define package-level `build` scripts with `vp build` for
Vite apps or `vp pack` for libraries. Run `pnpm build` from the root to
build in dependency order.

Keep unit tests beside the code they cover, using the same basename and
the `.spec.ts` suffix (for example, `index.ts` and `index.spec.ts`).

After `vp migrate`, check for automatic `minimumReleaseAgeExclude` entries
and remove them before verifying the lockfile.

OpenSpec is a local dev dependency. Run `pnpm install --frozen-lockfile` on
a fresh checkout. For each `openspec` command in the skills, use
`pnpm exec openspec` with the same arguments.
