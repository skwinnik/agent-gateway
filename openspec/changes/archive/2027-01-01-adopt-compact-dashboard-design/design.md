# Design

## Context

See [the proposal](proposal.md) for the motivation and [4 · Combined](reference/README.md) for visual targets. The prototype was moved out of Storybook into this change. Its Daemons view is the reference for density. Its other views reused the existing pages.

The dashboard owns the daemon subscription and selected runtime host. Other destinations use hash navigation, and feature pages own their data, headings and actions. Chats calculates its height from the old header. The UI Kit supplies controls to both the app and Storybook. These shared boundaries make a coordinated migration necessary.

## Goals / Non-Goals

**Goals**

- Give the shell a single source of navigation context and keep the feature tree mounted when the sidebar changes.
- Make the compact scale available at the control level so inline, portalled and loading states agree.
- Preserve the task hierarchy of each page. Use the same visual rules for a chat thread and a table while keeping their distinct layouts.

**Non-goals**

- Changes to permissions, domain status meanings, routes, management contracts, stored settings or live-update behavior.
- A second dashboard implementation, a density switch, a new UI dependency or a permanent prototype gallery.

## Decisions

### Derive the header and sidebar from the same destination

Keep `Dashboard`, `AppSidebar` and `SiteHeader` as the application shell. Derive the active branch, trail, current heading and available total from the existing route and selected host. Supply feature-owned titles or counts from the same loaded data the page displays. Use a stable fallback while loading and clear stale metadata on navigation. Avoid duplicate requests and a second router, both of which could disagree with the active view.

Use distinct navigation landmarks named **Dashboard** and **Breadcrumb**. Render the current crumb as the sole page `h1`, with the count as supporting information. Demote repeated body headings or remove them when redundant. Keep section headings, entity identity, dialog titles and actionable instructions.

| Current view | Trail after Agent Gateway                           | Navigation detail                                                                                                        |
| ------------ | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Daemons      | Daemons and total                                   | Agent Gateway and Daemons navigation explicitly clear the selected host, including on an unchanged hash.                 |
| Runtimes     | Daemons › {host} runtimes                           | Retain local host selection and the existing back action. Discard a stale host when leaving Daemons.                     |
| Agents       | Agents › Agent details when selected                | Preserve Integrations, Configuration, selected bot and cross-links. Keep the agent identity visible in the detail view.  |
| Chats        | Chats › Conversation when selected                  | Use the existing chat link builder for parent and mobile back navigation with search, agent, status and archive filters. |
| Telegram     | Telegram › Bot details or Telegram › Users & Groups | The parent opens the bot list. Preserve existing contextual return links to the originating agent separately.            |

Keep the desktop rail preference in the mounted shell, independent of drawer visibility. Use one navigation tree for the labelled sidebar and mobile sheet. The Telegram link and its disclosure are separate targets. On the rail, give Telegram a single menu trigger with two real links, indent the directory and mark the active branch. Reveal the directory after direct navigation or expansion. Close or dismiss overlays predictably on selection, Escape and breakpoint changes. Restore focus to a visible trigger on dismissal. Fully hiding desktop navigation would remove the shortcuts that motivated the rail.

### Set density in the UI Kit

Use the [measured reference](reference/README.md#visual-checkpoints) as the baseline at default text size. Apply compact defaults to shared typography, spacing, controls, feedback, overlays and tables. Expose purpose-specific variants for the underlined filter group and dot-with-text status where other uses need different emphasis. Use semantic theme values in shared components, including popup content. This avoids coupling feature styles to the internal markup of kit controls as the prototype does.

Keep `@agent-gateway/ui-kit/theme.css` loaded once in the application stylesheet. Import controls directly from the package root. Use Select for values and DropdownMenu for actions or navigation. Keep native controls, Radix and reusable interaction behavior inside the kit. Feature wrappers map domain values, permissions, validation and events to the public API. Leave application layout and feature state in the gateway.

### Fit the layout to the available work area

Use a 220 px labelled sidebar or 56 px rail at desktop widths with a 48 px header. Use the existing mobile breakpoint for the sheet. Use content width for toolbar wrapping, metadata stacking and action placement because opening the sidebar changes the space available at the same viewport width. Keep navigation keyboard-accessible and provide labels for icon-only actions. Permit text growth, visible focus rings, adequate touch targets and reduced motion.

Replace the common padded, centered page wrapper with a full-width work area. Align toolbars and table cells on the same gutter. Keep long forms and prose within readable measures. Loading placeholders occupy the same geometry as the final content. Differentiate first-use guidance, zero matches, failures and stale data. A universal fixed row height would clip diagnostics, long names and commands.

| Surface              | Adaptation                                                                                                                                                                                                                                                                                                                                      |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Daemons and Runtimes | Bring search, filters and actions together. Preserve invitation and deletion flows. Use compact rows for host metadata, runtime checks and actions, with room for detection results, errors and wizard steps.                                                                                                                                   |
| Agents               | Align identity, readiness and actions in the list. Keep the detail summary, integration assignments and configuration distinct. Bindings, warnings and repair actions remain legible at narrow widths.                                                                                                                                          |
| Chats                | Let the shell allocate remaining viewport height with flex or grid and bounded inner scrollers. Replace the fixed header subtraction in both loaded and skeleton layouts. Keep the list on the right on wide screens, and the list or thread on phones. Preserve transcript reading width, composer space, queue, permissions and turn details. |
| Telegram             | Use the same list and detail patterns for bots, connected agents and the directory. Group connection settings by decision, preserve explanations for unavailable choices and place validation near the affected controls.                                                                                                                       |
| API reference        | Keep the external link to the standalone Swagger UI at `/docs`. Scope typography, color, spacing, placeholder and error styling to the gateway-owned reference entry and stylesheet. Preserve the interactive operations and schema.                                                                                                            |

### Keep a single live catalog

Build the [catalog states](specs/system/dashboard-catalog/spec.md) with the existing page helper, local sessions and real dashboard. Prepare collapsed and open navigation states through the same controls operators use. Supply the related synthetic responses needed for linked views. Keep viewport and connection controls independent. A second preview shell could look correct while the shipped UI diverges. Verify the real API reference separately against a running gateway.

## Risks / Trade-offs

- [Two navigation landmarks and repeated link names] → Scope tests and story interactions to the relevant named landmark, menu or dialog. Verify the current heading and parent destinations.
- [Lost filters, drafts or live updates when switching layout] → Avoid keying feature content by navigation mode or viewport. Exercise toggles during editing, streaming and reconnection.
- [Dense rows obscure identity or critical actions] → Keep stable identifiers for actions, preserve disambiguation and confirmations, and allow multi-line rows. Check duplicate names, long commands and narrow layouts.
- [Compact choices or nested overlays become inaccessible] → Test keyboard traversal, visible focus, disabled choices, scrolling, nested Escape handling and focus restoration with touch and keyboard layouts.
- [A shared default misses a feature-specific override] → Review all UI Kit exports, application consumers and story states against the same checklist before release.

## Migration Plan

1. Establish the kit scale and component tests. Integrate the shared shell and compare Daemons with the archived reference.
2. Migrate each remaining feature, overlays and transient states, then check the standalone API reference. Keep catalog examples synchronized with each migrated surface.
3. Review all page and control families at desktop, tablet and phone widths. Ship the coordinated frontend and documentation together once the [tasks](tasks.md) pass. A partially migrated dashboard is incomplete.
4. To roll back, revert the coordinated gateway UI, UI Kit, catalog and documentation changes together and rebuild. No data migration or server rollback is necessary.
