# Proposal

## Why

Operators have to decode long strings to tell which agent will receive a Telegram conversation and who will have access after a move. Inconsistent status indicators, several names for the built-in runtime and repeated labels make the same information harder to scan elsewhere.

## What Changes

- Use **Built-in** wherever the dashboard or runtime wizard names the bundled runtime. Keep external names such as `pi` distinct and preserve exact identifiers for commands and API clients.
- Show configured runtimes in a table with separate runtime, command, status and action columns. Keep Edit and Remove on the right of the check result. Use one toolbar and return to Daemons through the breadcrumb.
- Align status markers with visible table headers. Keep the thin outline in cards, headerless lists and page headers.
- Show daemon and runtime names as plain values in **Basics**. Only a problem adds a warning triangle with a tooltip beside the affected value.
- Replace middle-dot chains throughout the dashboard, UI Kit, daemon CLI and Telegram bot with separate fields, short statements or labelled lines. Preserve content supplied by users and external systems.
- Show the saved path alone in the agent's **Workspace** row. Keep **None** and the explicit workspace choices in forms.
- Remove the repeated dashboard and API reminder under Telegram approval controls. Retain the warning about persistent choices.
- Show **Before** and **After** for each affected Telegram assignment, identify changes in access and separate the consequences of changing agents from the comparison.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `domain/dashboard-layout` covers consistent status presentation and readable metadata across dashboard views.
- `domain/runtime-onboarding` covers the built-in display name, status alignment and terminal runtime summaries.
- `domain/gateway-agents` covers the agent's saved workspace and binding indicators in Configuration.
- `domain/telegram-gateway` covers assignment review, approval guidance and bot-generated progress, queue and review messages.
- `system/ui-kit` covers the shared compact badge presentation and handling of selection details.

## Impact

Operators can compare access before saving, scan aligned statuses and distinguish the built-in runtime from external programs. The change touches the gateway dashboard and Telegram output, daemon runtime CLI, shared UI controls, runtime wording, tests and Storybook. It preserves runtime IDs, command arguments, stored data, API shapes, routing, authorization and delivery semantics.

Update `public-docs/overview.md`, `public-docs/runtimes.md`, `public-docs/agents.md`, `public-docs/providers.md` and `public-docs/chats.md` for current labels, checks and environment displays. Update `public-docs/telegram.md` for approval guidance, assignment comparisons and bot message examples.
