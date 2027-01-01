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

When writing or revising an OpenSpec plan that changes dashboard or UI Kit
appearance or behavior, include a separate Storybook task alongside any
operator documentation task. Name the affected pages or controls, the states
to add, update or retire, and how to verify them. Include changes such as
disabled options or removed dialogs. Skip this task for work with no UI effect.

- [ ] Update the Chats failure story in Storybook. Check the error message
      and retry action at mobile width and after reconnecting.

## Dashboard copy

Keep visible text to what operators need to choose, act or recover. Omit
labels, subtitles, placeholders and hints that repeat the surrounding
interface or explain implementation details. Keep clear field labels,
accessible names and warnings about consequences. Show guidance where
the operator needs it.

## Dashboard controls

Import shared controls directly from `@agent-gateway/ui-kit` and load
`@agent-gateway/ui-kit/theme.css` once in the application stylesheet.
Use `Select` for choosing a value and `DropdownMenu` for actions. Keep
native control implementations, Radix imports and component generation
inside `packages/ui-kit`. Avoid application barrels and local copies.

Use a distinctly named feature wrapper to map domain values, permissions,
validation or events to kit props. Keep layout and feature state in the
application. For missing reusable behavior, extend the kit or add a shared
control there with a colocated test. Export it at the package root, update
the reserved names in `scripts/lint/ui-kit.ts` and run `pnpm check` and
`pnpm test`. See [the examples](packages/ui-kit/README.md).
