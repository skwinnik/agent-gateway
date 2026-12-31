# Design

## Context

Sixteen gateway files import from `components/ui` at `b4a8540`, rising to nineteen with the Telegram changes in [PR #25](https://github.com/skwinnik/agent-gateway/pull/25). The seven modules there depend on React, styling helpers, icons and Radix. The main stylesheet mixes theme definitions with dashboard and transcript rules. The shadcn configuration still targets the gateway's local UI directory.

PR #25 adds a check for native `select` elements in gateway TSX. It misses other native controls, direct Radix usage in `chat-menu.tsx` and component substitutes. The Telegram migration and its regression tests assume that work is available. CI runs checks and tests before the workspace build. See [the proposal](proposal.md) and [the contract](specs/system/ui-kit/spec.md).

## Goals / Non-Goals

- Give the kit ownership of reusable interaction, accessibility, visual variants and theme tokens. Give features ownership of option semantics, copy, validation, data access, navigation and responsive layout.
- Keep local development, tests and CI usable from a clean install. Preserve the existing release artifacts.
- Exclude a public package release, Storybook, a general CSS policing system and changes to operator workflows. Vendor-rendered Swagger and Markdown content stay outside the dashboard control migration.

## Decisions

### 1. Use one private, source-first workspace package

Create `packages/ui-kit` with `private: true` and a `workspace:*` development dependency from the gateway. Follow the protocol package's TypeScript source export pattern. Expose named component exports and types from `@agent-gateway/ui-kit` and a separate `@agent-gateway/ui-kit/theme.css` stylesheet. Keep component files and styling helpers private. Limit root runtime exports to components so their names form an unambiguous reserved set.

Use React and React DOM as peers with local development dependencies for tests. Move Radix and component variant dependencies to the kit. Declare directly used icons and class helpers where consumed. Keep application imports out of the kit. Give the library a `vp pack` build. Vite bundles the components into the gateway client. A dist-only entry would introduce a build prerequisite before the existing check and test steps. A local application alias would leave other consumers dependent on the gateway source tree.

### 2. Split the reusable parts from their feature owners

| Existing use                       | Kit responsibility                                                                  | Gateway responsibility                                               |
| ---------------------------------- | ----------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Seven UI modules                   | Button, Input, Select, Dialog, Sheet, Separator and Table, including compound parts | Dialog contents, column definitions, data and events                 |
| Agents, Daemons and runtime wizard | SegmentedControl with pressed state, SearchInput with icon and accessible name      | Filters, source selection, query state and reset behavior            |
| Onboarding and Telegram            | Checkbox, Radio and Textarea with labels, form props and refs                       | Launch mode, read-only command selection, trigger and policy values  |
| Chat actions                       | DropdownMenu trigger, portal, content and items                                     | Rename and archive commands, permissions and errors                  |
| Loading, statuses and empty views  | Skeleton, FieldSkeleton, Badge, Alert and EmptyState                                | Page-specific skeleton layouts, status mapping, messages and actions |

Keep Select for values and DropdownMenu for actions. Preserve trigger refs, `asChild` composition, button submit semantics, keyboard dismissal, portal positioning and focus return. Reuse native controls inside the kit where they already provide the right semantics. A wholesale rewrite using new primitives would put form behavior at risk.

Keep Telegram's inheritance mapping in its field adapter, agent identity in feature options, and `@assistant-ui/react` thread and composer behavior in Chats. A common agent picker with embedded availability policy would conflate new-bot selection with the settings editor's need to display an unavailable binding.

### 3. Ship a single theme and explicitly include package sources

Move shared theme variables, state variants and reusable control styles from `apps/gateway/src/index.css` into the public stylesheet. Centralize colors, typography, radii and interaction states. Keep a single Tailwind entry and font import, include the kit theme once and use a stylesheet-relative `@source` for the kit's TypeScript components. Preserve the application's chat Markdown and syntax highlighting styles. Point component generation at the kit so it cannot recreate the retired UI tree.

Explicit source discovery avoids relying on workspace links or the build working directory. Keeping Tailwind compilation in the consumer avoids a second reset and a second set of utilities. Verify classes used only in the kit in the packaged dashboard, including focus rings and portaled menu sizes.

### 4. Enforce usage at three levels

Use the root Vite+ lint configuration and the existing `pnpm check` CI step. Apply import checks to application TS and TSX, including helpers and barrels. Scope element checks to JSX. Keep the existing default plugins and checks enabled. Allow the kit's own implementations to use native elements and Radix.

| Check                        | Coverage                                                                                                                                                                                                                    |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `react/forbid-elements`      | Reject native `button`, `input`, `textarea`, `select`, `dialog` and table tags in application JSX. Give each a replacement hint. Keep structural markup, forms, labels and links available.                                 |
| `no-restricted-imports`      | Block `radix-ui`, its subpaths, `@radix-ui/*`, old UI paths, kit internals and relative source access. Cover re-exports, the gateway's `@/` alias and paths through workspace directories. Allow the public root and theme. |
| Local TypeScript Oxlint rule | Check reserved component bindings and JSX references against their public source. Cover static paths and re-export forms missed by the built-ins. Report the exact source and suggested import.                             |

Keep a small reserved-name list in the lint tooling and test it against the kit's public runtime exports. This avoids loading React or CSS during lint and detects drift when components are added. Put the plugin and its colocated tests under `scripts/lint`, include them in root typing and test discovery, and load TypeScript directly with the existing Node 24 toolchain. Use a distinct plugin name. Declare tooling dependencies at the root.

Resolve imports and references in lexical scope. Accept a public named export under a nonreserved alias and a public namespace member. Reject mismatched reserved aliases, foreign reserved exports even when renamed, local components shadowing a reserved name, foreign JSX members and application barrels that re-export kit components. Check both the imported and local names. Ignore type-only names for component identity and ordinary property reads. Keep path restrictions independent of component identity.

Allow the existing chat composer input by its exact `@assistant-ui/react` binding and feature integration, including its ref and Enter handling. An unrelated namespace named `ComposerPrimitive` must receive no exemption. Feature components with descriptive names can wrap kit controls. Import restrictions alone cannot distinguish a local `Select` from the public one. Conversely, name matching alone would reject legitimate aliases and the composer integration.

## Risks / Trade-offs

- **Limited static detection.** An unrelated name and arbitrary markup can imitate a control. Use review and `AGENTS.md` for semantic duplication. Keep diagnostics tied to identifiable syntax and imports.
- **Unexpected lint failures.** Exercise allowed and forbidden fixtures with the actual configuration, including shadowing, namespaces, aliases and helpers. Protect non-UI code and application layout utilities from unrelated restrictions.
- **Lost interaction or styles.** Cover fieldset disabling, form submission, forwarding refs, focus restoration, scrolling and duplicate labels in component and feature tests. Inspect the built client on narrow and wide screens.
- **Distribution drift.** Keep the package private, run the existing packaging checks and verify that the installed gateway serves the dashboard without workspace files.

## Migration Plan

1. Introduce the kit, its public API and theme, then move the existing modules and update their consumers together. Include the native select check from PR #25 from the start.
2. Consolidate the additional controls and migrate feature uses. Remove the old UI directory, direct primitive dependency and obsolete generator paths.
3. Enable the complete rules after each covered control has a replacement. Land all rules, fixtures, contributor guidance and migrations in the same change.
4. Run clean verification and exercise packaged views before merging. To roll back, revert the coordinated changes and rebuild the gateway. No stored data, API or daemon migration is required.
