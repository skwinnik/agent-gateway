# Tasks

## 1. Shared controls and status badges

- [x] 1.1 Extend the UI Kit's `Badge` dot treatment for standalone statuses, table columns and outlined buttons. Add `badge.spec.ts` covering the single frame, tones, wrapping, passive semantics and unchanged pill variant. Check tooltip and disabled button behavior with the existing kit tests.
- [x] 1.2 Update `Select` to show separate lines for option details and generated title text. Extend `select.spec.ts` for long and duplicate labels, omitted titles, keyboard selection, disabled choices, focus return and exact selected IDs. Update `packages/ui-kit/README.md` with verified usage of both controls.
- [x] 1.3 Apply the shared treatment to the gateway header, daemon and agent states and Telegram badges. Align unframed markers with visible headings and restore outlines in headerless cards. Cover live connection changes, row navigation, non-navigating diagnostic tooltips and passive Ready states in the dashboard and feature tests.
- [x] 1.4 Update Storybook UI Kit Feedback / Badges, Layout / Compact Rows and Select, plus Navigation, Daemons, Agents and Telegram status examples. Inspect all tones, passive and actionable badges, a disabled option, long details and reconnection at desktop and mobile widths. Compare marker alignment to visible headings in Daemons, Agents and Telegram bots. Verify outlines on cards and standalone badges, visible focus, tooltip gestures and no extra tab stop.
- [x] 1.5 Use the `public-docs` skill to update `public-docs/overview.md` for gateway and resource status badges. Verify the mobile connection indicator and reconnect guidance against the previews.

## 2. Runtime display and daemon details

- [x] 2.1 Centralize the dashboard runtime display label using the exact built-in ID. Update runtime names, accessible status and check labels, the shared read-only message and API reference prose. Test **Built-in** beside external `pi` in `dashboard.spec.ts`, including independent checks, unchanged IDs, read-only behavior and safe error details.
- [x] 2.2 Render a runtime table with a command column and status checks before right-aligned actions. Use one toolbar without the host name, badge or back button. Test return via the Daemons breadcrumb. Verify mixed rows, keyboard order, touch inspection, one check per activation, disabled overlap protection, Check all and Refresh with dashboard tests.
- [x] 2.3 Separate platform and version, runtime launch and registry details, command arguments, environment key names and error recovery in Daemons, Runtimes and the wizard. Test long references, missing prerequisites, exact arguments and hidden secret values. Check both HTML page titles for concise wording.
- [x] 2.4 Update Storybook Daemons / Populated and Runtimes / Populated, Long Command, Empty, Pi Only, Pi And External, Checking, Wizard and Unavailable. Give the built-in examples neutral display names and fix setup queries. Open each directly on desktop and mobile to check column alignment, mobile status outlines, command wrapping, check hints, disabled actions and the single toolbar.
- [x] 2.5 Use the `public-docs` skill to update `public-docs/runtimes.md` and `public-docs/overview.md` for **Built-in**, table columns, breadcrumb navigation and check inspection. Verify the examples still distinguish an editable `pi` and identify the correct command argument.

## 3. Agents, Providers and Chats

- [x] 3.1 Apply the display label to agent rows, search, headers, creation, editing and repair. Keep duplicate hosts distinguishable with separate state details. Test selection by ID, search by visible name and hidden path, model selection and external `pi` behavior in `agents.spec.ts`.
- [x] 3.2 Show plain daemon and runtime values in Basics. Add a warning triangle and icon-only tooltip trigger for each affected value. Display only the path or **None** for Workspace. Verify healthy, pending, unknown, offline, removed and deleted states, tooltip access, wrapping and unchanged form choices in `agent-detail.spec.ts` and dashboard tests.
- [x] 3.3 Separate model, provider, key, custom authentication and header names in agent and provider views. Verify long names, absent keys, masked values and runtime-independent provider copy with agent detail and provider tests.
- [x] 3.4 Update New chat, list, thread and details to show separate environment, source, queue, author, delivery, tool and decision information. Use the snapshot runtime for labels and warnings. Extend `chats.spec.ts` for **Host path** and **None**, external versus built-in warnings, intact message content, queue actions and history after a rebind.
- [x] 3.5 Update Storybook Agents / Populated, Configuration, Unavailable Binding, Offline Daemon, Pending Daemon, Unknown Daemon, Deleted Daemon, built-in create and edit, long model and binding repair states, Providers / Populated and Masked Headers, and Chats / New Chat, built-in and external, Telegram, queued and failed states. Refresh story names and setup queries. Verify full paths, plain healthy bindings, hover and tap hints on warning icons, distinct warnings, mobile wrapping and retry after reconnection in `pnpm storybook`.
- [x] 3.6 Use the `public-docs` skill to update `public-docs/agents.md`, `public-docs/providers.md` and `public-docs/chats.md`. Check the walkthroughs against **Built-in**, binding warnings, the saved path, separate provider fields, chat snapshots and file and charge warnings.

## 4. Telegram settings and assignment review

- [x] 4.1 Return structured before and after assignments from `telegram-assignments.ts` while keeping the existing moves payload. Add `telegram-assignments.spec.ts` for private users, All topics, explicit topics, unchanged exceptions, inherited audiences, same-owner releases and missing successors. Verify scopes and identity comparisons independently of display names and list order.
- [x] 4.2 Render the inline preview and move or release dialog from the same comparisons. Show the bot, per-scope headings, changed fields, disabled or unavailable access, and a separate consequence warning. Extend `telegram-settings.spec.ts` for Pavel, mixed moves and releases, duplicate names, cancellation with the draft intact, stale data, conflicts and one exact confirmed write.
- [x] 4.3 Reuse structured fields for coverage, reserved exceptions, conflicts, enablement and disconnect previews. Separate Telegram settings, retained connections, registration identities and readiness details. Verify deleted agents, unknown directory entries, audience restrictions and preserved review actions in Telegram and agent integration tests.
- [x] 4.4 Remove the repeated dashboard/API reminder at all four approval levels. Test inherited and explicit **Everyone with access** warnings, restricted policies and unchanged reviewer selection in `telegram-settings.spec.ts`.
- [x] 4.5 Update Storybook Telegram / Agent Integrations, Connection Settings, Connected Agents, Retained Connection, Review Registration and Bot Details. Add directly openable private move, group and topic move, inactive owner, mixed release and no-successor reviews using local fixtures. Check desktop columns, mobile stacking, changed fields, warnings, cancel and confirm behavior, and reopening the initial state.
- [x] 4.6 Use the `public-docs` skill to update `public-docs/telegram.md` with a move and a topic release example. Verify the approval controls, effective audience, unchanged reservations, stopped work, retained history and fresh conversation guidance against the stories.

## 5. Daemon CLI

- [x] 5.1 Separate execution context, source, version, target, disabled reasons, summaries and check results in `runtimes/cli.ts` and `runtimes/wizard.ts`. Use **Built-in** for the display label and preserve literal IDs. Exercise narrow output, registry, detected and custom flows, secret masking, cancellation and mixed checks in the CLI, wizard and built-in runtime tests.
- [x] 5.2 Use the `public-docs` skill to update `public-docs/runtimes.md` for terminal review and check output. Verify the list and check examples still use the correct IDs and describe the actual fields.

## 6. Telegram bot messages

- [x] 6.1 Format tool progress as short phrases and remove the old separator from the page sizing calculation. Extend `telegram/delivery.spec.ts` to verify missing fields, allowed information, one line per call, the 4096-character limit, original part boundaries and late edits across parts.
- [x] 6.2 Split queued request and protected review metadata into labelled lines. Verify paused order, original identifiers, unchanged supplied content, review scope and available choices in `telegram/routes.spec.ts` and `telegram/reviews.spec.ts`.
- [x] 6.3 Use the `public-docs` skill to update `public-docs/telegram.md` examples for progress, queue and private review. Compare each with the tested messages and check that public progress reveals only action and status.

## 7. Integration verification

- [x] 7.1 Scan active product sources, HTML, stories, tests and operator examples for generated middle-dot separators, equivalent escapes, substitute chains and obsolete built-in labels. Check remaining matches against literal input, external identities and technical ID requirements. Verify supplied names and messages with punctuation survive unchanged.
- [x] 7.2 Run `pnpm check`, `pnpm test` and `pnpm build` from the repository root. Resolve failures and verify that the gateway, daemon and shared packages pass together.
