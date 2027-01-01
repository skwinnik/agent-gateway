# Proposal

## Why

Operators have to find small, separate actions to open a daemon, check a runtime or change a Telegram setting. The Storybook review also found repeated headings, unused space and diagnostic text that makes related rows harder to scan.

## What Changes

- Open daemon and agent details from the whole row while keeping independent actions separate. Remove the computer icon and both versions of the **Runtimes** action. Show the selected daemon and its runtimes together.
- Make the runtime check result the button for a new check. Explain the result in a tooltip and use pencil and trash icons for editing and removal.
- Give agents a consistent icon next to their name. Use the full content width for both agent tabs, drop the repeated **Integrations** heading and shorten deletion copy while keeping the chat impact visible.
- Offer token registration and managed creation under one **Add bot** action. Remove explanatory text from the Telegram list toolbar.
- Use switches for **Bot Management Mode** and individual agent connections. Keep the existing confirmation and review steps.
- Put hidden issue counts in **Status**, move bot diagnostics into badge tooltips and remove decorative Telegram icons from the tree.
- Show a compact, read-only list of connected agents with their icons, names and readiness. Remove the extra heading and instructions. Link the empty state to agent selection without naming controls.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `domain/daemon-onboarding` — Open the selected daemon from its list row and keep deletion independent.
- `domain/runtime-onboarding` — Check a runtime through its status, inspect the reason and access compact row actions.
- `domain/gateway-agents` — Update agent identity, row navigation, tab layout and deletion confirmation.
- `domain/telegram-gateway` — Revise registration entry points, status explanations, management and connection controls, and navigation to connected agents.
- `system/ui-kit` — Support controlled switches, independent actions in navigable rows and tooltips on existing action controls.

## Impact

Operators can open records from a larger target, inspect a problem before acting and review changes to Telegram access as before. Existing agent and bot links, gateway APIs, runtime checks, saved records, assignments and access rules remain compatible.

Work covers the dashboard and its isolated stories in `apps/gateway`, reusable controls in `packages/ui-kit`, and the public control names in `scripts/lint/ui-kit.ts`. No new service or dependency is required.

Update `public-docs/overview.md` for the revised entry points, `public-docs/runtimes.md` for daemon selection and checks, `public-docs/agents.md` for agent navigation, deletion and connection review, and `public-docs/telegram.md` for registration, switches, diagnostics and the connected-agent list.
