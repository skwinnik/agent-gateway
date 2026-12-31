# Proposal

## Why

Reviewing a chat permission prompt or a connection loss currently requires arranging live gateway state or reading a component test. Developers need a reproducible view of each screen and a way to interrupt and restore updates while inspecting it.

## What Changes

- Add a local Storybook catalog available through `pnpm storybook` without starting the gateway, daemon or any external service.
- Give each page scenario a direct link. Show the real dashboard shell around Daemons, Runtimes, Agents, Chats and Telegram, and provide a separate UI Kit section for shared controls.
- Let developers switch the simulated backend connection and viewport independently of the selected story. Preserve the open screen during connection changes so developers can see stale data and recovery.
- Use repeatable, synthetic data shared with tests. Keep all reads, writes and live updates inside the preview.
- Require a separate Storybook checkbox in every OpenSpec task list that changes dashboard UI or shared controls. Name the affected stories and states to add, update or remove. Keep the existing public documentation task independent.

## Capabilities

### New Capabilities

- `system/dashboard-catalog` covers isolated previews, page and control coverage, connection transitions and the maintenance rule for UI changes.

### Modified Capabilities

## Impact

Contributors gain a local review command and a Storybook maintenance step when planning UI work. Changes touch workspace scripts and development dependencies, dashboard and UI Kit stories, test fixtures, contributor documentation and the project task rules in `openspec/config.yaml`.

The existing development commands, published applications, management API and operator workflows stay unchanged. No operator guide updates are needed.
