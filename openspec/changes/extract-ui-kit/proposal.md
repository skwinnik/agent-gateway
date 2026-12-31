# Proposal

## Why

The Telegram bot dialog and settings editor in [PR #25](https://github.com/skwinnik/agent-gateway/pull/25) initially used separate dropdowns even though the dashboard already had a shared Select. The fix in that PR catches native selects, but a second component with the same name or a direct library import can still bypass the shared behavior.

## What Changes

- Give workspace applications one private UI Kit with a public component API and a shared theme.
- Move the dashboard's seven existing UI modules into the kit. Consolidate reusable controls and patterns such as segmented filters, search fields, choice controls, action menus, loading indicators and empty states.
- Migrate the gateway to the kit while keeping screen layout, feature state, data access and policy decisions in the application.
- Make local checks and CI reject covered native controls, direct primitive imports, private paths and substitutes for reserved UI Kit components. Report the approved replacement at the offending source location.
- Document how to use and extend the kit in `AGENTS.md` and the architecture guide.

## Capabilities

### New Capabilities

- `system/ui-kit` defines the shared component and theme contract, the application boundary and the violations that must fail verification.

### Modified Capabilities

## Impact

The change affects `packages/ui-kit`, the gateway dashboard, workspace dependencies, lint configuration and tests. The kit ships inside the gateway's existing browser assets. The two published applications, management API, daemon protocol and installation steps stay unchanged.

This is an internal migration with existing operator workflows, labels and interaction behavior preserved. No operator guide changes are planned. Storybook, a visual redesign and a blanket ban on Tailwind utilities are outside this change.
