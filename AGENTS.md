# Workspace

## Language

Use English for all repository content and commit messages, regardless of
the conversation language. This includes documentation, OpenSpec artifacts,
file names, identifiers, comments, test descriptions, and user-facing text.

## Tooling

Use pnpm from the repository root. Put applications in `apps/*` and shared
packages in `packages/*`. Keep the 24-hour minimum release age in effect.

Use the local Vite+ CLI via `pnpm exec vp`. Run `pnpm check` for formatting,
linting and type checks, and `pnpm test` for tests. Import test APIs from
`vite-plus/test`. Define package-level `build` scripts with `vp build` for
Vite apps or `vp pack` for libraries. Run `pnpm build` from the root to
build in dependency order.

After `vp migrate`, check for automatic `minimumReleaseAgeExclude` entries
and remove them before verifying the lockfile.

OpenSpec is a local dev dependency. Run `pnpm install --frozen-lockfile` on
a fresh checkout. For each `openspec` command in the skills, use
`pnpm exec openspec` with the same arguments.

## Typed source and tests

Keep Node application and package source in erasable TypeScript ESM. Use
explicit relative `.ts` imports and type-only imports for contracts. Node 24
must run source entries through real workspace package links without `dist`.
Keep browser components in TSX and import them through the shared UI package;
Node entry points consume the UI package's built resources, never TSX source.

Treat JSON, environment values, SQLite rows, child results and network data as
unknown until checked at the boundary. Give exported operations and nontrivial
inputs and results explicit types. Keep transaction callbacks synchronous and
preserve their operation argument and result types. Do not use `any`, unsafe
casts, non-null assertions as proof, suppressed diagnostics or executable
source strings. Child processes belong in readable modules and must have hard
deadlines and cleanup.

The root `tsconfig.node.json` and `tsconfig.browser.json` cover their respective
sources, configurations and adjacent TS(X) tests. Keep both projects in
`pnpm check`. Add behavior tests beside modules using `vite-plus/test`; retain
real process and browser fixtures for transport, access and package contracts.
Use the shared `packages/admin-ui` resources at gateway pack time and prepare
them once for a source test suite, outside gateway child launches.

Delivery commands belong in focused `devops/` modules with adjacent tests.
Workflows call those modules without embedded programs. Keep package acceptance
against the actual packed entry and preserve the gateway's three workspace
devDependencies and pinned `jose` version.
