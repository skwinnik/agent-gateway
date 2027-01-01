# Tasks

## 1. Shared controls and theme

- [x] 1.1 Inventory the exports in `packages/ui-kit/src/index.ts`, their stories and their gateway consumers against the [reference](reference/README.md). Establish the compact type, spacing, border, color, radius and focus values in the shared theme. Verify a single kit theme import in the dashboard and matching computed styles in Storybook.
- [x] 1.2 Align Button, Input, SearchInput, Textarea, Select, Checkbox, Radio and SegmentedControl. Add the underlined filter presentation and test keyboard selection, focus, invalid input and disabled choices in colocated tests.
- [x] 1.3 Update Table and its parts, Separator, Badge, Alert, Skeleton, FieldSkeleton and EmptyState. Test labelled dot statuses, table semantics and recovery actions. Check alignment of loading and populated rows with wrapped text.
- [x] 1.4 Align DropdownMenu, select popups, Tooltip, Dialog and Sheet with inline controls. Test portal styling, keyboard traversal, nested Escape handling, focus restoration and scrollable long forms at phone width.
- [x] 1.5 Document the supported compact presentations in `packages/ui-kit/README.md`. Verify examples import the package root, update `scripts/lint/ui-kit.ts` for any new reserved controls and run `pnpm check` and `pnpm test`.
- [x] 1.6 Update Storybook **UI Kit** for every control family above. Compare a mixed toolbar, focused and disabled fields, selected filters, dense tables, feedback and nested overlays at desktop and mobile widths. Confirm all public families are represented and keyboard behavior matches the tests.

## 2. Dashboard navigation and standalone reference

- [x] 2.1 Update `dashboard.tsx`, `app-sidebar.tsx` and `site-header.tsx` to share a 48 px header, labelled sidebar, icon rail and mobile drawer. Test switching modes while retaining the page, active work and connection state. Confirm the drawer closes on selection or dismissal.
- [x] 2.2 Separate Telegram disclosure from its link. Add the rail dropdown with Telegram and indented Users & Groups. Test direct entry, keyboard operation, Escape, active branch, return to expanded mode and the absence of a separate directory icon.
- [x] 2.3 Derive breadcrumbs and totals from the existing route, selection and loaded data. Remove redundant page headings across all views. Scope `dashboard.spec.ts` and affected tests by named landmark and verify one main heading, working ancestors, preserved deep links and distinct gateway status for each route.
- [x] 2.4 Replace the shared padded wrapper with the responsive work area and align common loading, empty and error components. Compare the loaded and lazy-loading layouts on all routes and verify stale data and retry actions remain accessible.
- [x] 2.5 Keep API reference at the foot of every sidebar mode. Align the gateway-owned styles in `reference.css` with the dashboard. Verify `/docs` opens separately on a running gateway, loads the schema and shows usable operation controls. Check the loading and error presentations.
- [x] 2.6 Add Storybook **Pages** examples for the collapsed rail, open Telegram dropdown and mobile drawer using the real Dashboard and isolated sessions. Reopen each example, follow the directory and breadcrumb links, and change backend state without losing the page. Verify the retired **Design / Daemons** variants remain absent.
- [x] 2.7 Use the `public-docs` skill to update `public-docs/overview.md` for navigation, breadcrumbs and connection status and `public-docs/management-api.md` for the API shortcut. Follow both desktop and mobile instructions against the dashboard.

## 3. Daemons and Runtimes

- [x] 3.1 Migrate `data-table.tsx`, status, search, filters and Add daemon to the reference toolbar and full-width table. Test duplicate names, ID search, totals, no matches, stale rows and responsive action placement. Compare the populated view with the [visual checkpoints](reference/README.md#visual-checkpoints).
- [x] 3.2 Adapt onboarding, creation, connection command and deletion dialogs. Verify copy, expiry, pending and connected states, disabled actions and full-ID confirmation in the daemon tests and at phone width.
- [x] 3.3 Migrate Runtimes and the runtime wizard. Test host selection, checks, detection, registry and custom choices, editing, replacement, removal and offline restrictions. Verify both Daemons and Agent Gateway clear host selection, including after leaving and returning.
- [x] 3.4 Update Storybook **Pages / Daemons** and **Pages / Runtimes**. Cover populated, empty, loading, first failure, interrupted, add, waiting, delete, wizard and unavailable states. Filter before disconnecting, reconnect and check preserved rows and actions at wide and narrow widths.
- [x] 3.5 Use the `public-docs` skill to update `public-docs/daemon-setup.md` and `public-docs/runtimes.md` for the toolbar, row actions, wizard and return navigation. Walk through the documented flow on a narrow screen.

## 4. Agents

- [x] 4.1 Migrate the Agents list, status labels and create, edit and delete surfaces. Verify duplicate-name disambiguation, readiness, disabled bindings, validation and confirmation in the agent tests.
- [x] 4.2 Adapt agent details, Integrations and Configuration. Test direct configuration links, selected bot, unavailable binding repair, return from Telegram and preserved edits during sidebar changes.
- [x] 4.3 Update Storybook **Pages / Agents** for empty, populated, failure, create, details, configuration and unavailable binding. Verify readiness labels, tabs, responsive actions and repair guidance at desktop and phone widths.
- [x] 4.4 Use the `public-docs` skill to update `public-docs/agents.md` for list actions, detail tabs and binding repair. Verify the instructions against both available and unavailable examples.

## 5. Chats

- [x] 5.1 Update `chat-layout.tsx`, its skeletons, list, filters, menus and thread header to use the space below the shared header. Test wide split view, mobile list and thread, filtered back navigation, archive selection and resizing without losing a draft.
- [x] 5.2 Adapt transcript, rich text, tool and turn details, permission prompts, queue and composer. Verify full commands and permission choices, streaming, failure recovery, fresh context and read-only Telegram conversations in chat tests. Check long content and actions on a phone.
- [x] 5.3 Update Storybook **Pages / Chats** for empty, initial failure, history, streaming, permission requested, queued, failed turn and Telegram read-only states. Check failure text and retry at mobile width, disconnect and reconnect, and confirm the same thread and history remain visible.
- [x] 5.4 Use the `public-docs` skill to update `public-docs/chats.md` for filters, mobile return, thread actions and recovery. Verify a filtered round trip and read-only guidance against the corresponding views.

## 6. Telegram

- [x] 6.1 Migrate bots, bot details, connected agents, diagnostics, token dialogs and Users & Groups. Test add, replace and remove actions, directory failures, retry and navigation from both sidebar modes.
- [x] 6.2 Adapt connection settings, checks, assignments, access and approval controls. Verify disabled choices, overrides, conflicts, reassignment, validation and save behavior in Telegram and agent integration tests. Confirm long settings remain navigable on a phone.
- [x] 6.3 Update Storybook **Pages / Telegram** for empty, bots, bot details, agent integrations, connection settings, Users & Groups and failed read. Check the dropdown path, parent link, disabled controls and recovery on mobile and desktop with synthetic data.
- [x] 6.4 Use the `public-docs` skill to update `public-docs/telegram.md` for both directory entry points, bot details and connection settings. Follow the documented paths from the labelled sidebar and the rail.

## 7. Cross-page acceptance

- [x] 7.1 Run `pnpm storybook` and review every Pages and UI Kit family against [Combined](reference/README.md) at 1440 × 900, 820 × 1180 and 390 × 844. Check wrapping, focus, reduced motion and overlays. Confirm all surfaces follow the new scale and every action remains reachable without page-wide horizontal scrolling.
- [x] 7.2 Exercise the real dashboard across Daemons → Runtimes, Agents → Telegram, Chats → filtered list and Telegram → Users & Groups. Check browser history, live updates and reconnect behavior. Verify Storybook sessions stay isolated from the running gateway.
- [x] 7.3 Run `pnpm check`, `pnpm test` and `pnpm build` from the repository root and resolve any failures. Confirm the built dashboard and standalone reference load with their intended styles.
