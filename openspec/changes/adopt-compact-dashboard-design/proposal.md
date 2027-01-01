# Proposal

## Why

Operators lose space to repeated headings, wide gutters and tall rows, and hiding the sidebar removes their shortcuts. The approved **4 · Combined** prototype shows how to keep navigation and context visible while fitting more work on screen.

## What Changes

- Adopt the [Combined design reference](reference/README.md) and its [exact prototype snapshot](reference/combined.patch) across **every dashboard page, component and state**. Daemons is the visual example. The change is complete only when Runtimes, Agents, Chats and Telegram follow the same design, including detail views, dialogs and transient states.
- Put the sidebar toggle, breadcrumb trail and connection indicator in a single compact header. Use the current page as the heading and keep list counts alongside it.
- Keep a labelled sidebar on desktop that collapses to icons. Nest **Users & Groups** under **Telegram** in the expanded sidebar and in the Telegram dropdown when collapsed. Use a dismissible drawer on mobile.
- Bring filters, search and primary actions together above full-width lists. Use short rows, fine separators, readable status labels and consistent control sizes. Adapt this hierarchy to forms, conversations and overlays without hiding essential information.
- Apply the same visual language to the gateway-owned API reference styles while preserving the standalone interactive reference at `/docs`.
- The temporary **Design / Daemons / 4 · Combined** story now lives only in this proposal. Maintain live examples through **Pages** and **UI Kit** using the shipping UI.

## Capabilities

### New Capabilities

- `domain/dashboard-layout` defines how operators move between pages, keep their place and use compact views at different widths.

### Modified Capabilities

- `system/ui-kit` adds a consistent compact presentation across shared control families, including overlays and feedback.
- `system/dashboard-catalog` adds repeatable navigation previews built from the shipping dashboard and retires the standalone design preview.

## Impact

Operators can reach every destination from the collapsed sidebar and return to parent views using breadcrumbs. The new density changes where controls appear while preserving actions, keyboard access, permissions, URL behavior, live updates and ongoing work.

The change covers `apps/gateway`, `packages/ui-kit`, their tests and Storybook stories. It requires no new service, management API, CLI, storage format or external UI dependency.

Update `public-docs/overview.md` for the navigation model, `daemon-setup.md`, `runtimes.md` and `agents.md` for lists and detail navigation, `chats.md` for filtered return paths, `telegram.md` for both directory entry points and `management-api.md` for the API reference shortcut.
