# Design

## Context

The review in [the proposal](proposal.md) spans the gateway dashboard, the UI Kit and Storybook. `Dashboard` already selects a daemon by ID and renders `Runtimes`. Agent details use hash links. Telegram reads bots, management records and agents separately. Its connection and management dialogs verify the requested change before writing.

The kit has a plain `TableRow` and a `Tooltip` that creates a button and consumes clicks. It has no switch. Storybook uses the real dashboard with a local client. Some story setup functions click controls that this change removes.

## Goals / Non-Goals

**Goals**

Keep a single keyboard destination for each row, a single button for each runtime check and a single source of truth for each switch. Preserve review, retry and recovery paths across desktop and mobile layouts.

**Non-Goals**

No new API, daemon URL scheme, avatar storage or upload, changes to Telegram permissions, or redesign of chat and directory screens. The icon reserves space for a future image. Bot detail tabs keep their current outer width.

## Decisions

### Open details through the primary row control (review 1, 4, 17–19)

Extend the kit's `TableRow` with opt-in behavior for a designated primary link or button. Keep native table semantics and one focusable primary control. Forward an ordinary click on passive content to that control once. Ignore handled events, modified clicks, text selection, events outside the physical row including dialog portals, and clicks within any interactive target. Protect disabled action hit areas too, since the current button styles disable pointer events. Give enabled rows a pointer cue and visible keyboard focus. A link wrapping a whole row would conflict with table semantics and nested actions.

Keep the selected-host state and existing return paths in `dashboard.tsx`. Use a name button in `data-table.tsx`, remove both responsive **Runtimes** triggers and the monitor, and adjust column widths and skeletons. Present the existing host view as **Daemon details** in `site-header.tsx`, with the host name, availability and **Configured runtimes** on the page. A second host screen would duplicate loading, reconnect and unsupported-host handling.

Keep `agentLink` on agent names. Share a small agent identity presentation with a fixed icon slot between `Agents` and `ConnectedAgents`. Pass the dashboard daemon snapshot through `Telegram` for the same `agentStatus` and `AgentStatus` mapping as the Agents list. Reuse label disambiguation and retain `agentLink(agentId, botId)` so the row opens the correct connection. A bot's polling state cannot establish agent readiness. Keep the **Deleted agent** fallback and cleanup link for retained connections.

### Combine check and result without losing inspection (review 2–3)

Use one small kit button in `runtimes.tsx` with a colored dot, status text and an accessible name identifying the runtime, action and state. Reuse `verify([runtimeId])`, the existing lock, per-ID outcomes and revision handling. Keep **Checking** transient and announce updates. The tooltip describes a successful ACP v1 check, a safe failure code and message, or the absence of a result. Explain that activation runs a check. Match Agents' pencil and trash actions with runtime-specific accessible names.

Give `Tooltip` an opt-in mode that composes with the supplied button. The current trigger would nest buttons and consume the check. Hover or focus reveals the hint without a request. For touch, use press and hold to inspect and suppress the resulting click. A normal tap runs one check. Preserve tap-to-inspect for passive bot badges, Escape dismissal and accessible descriptions in both modes.

### Use the agent page's content edges (review 5–7)

The two `max-w-5xl` limits live on separate sections in `agent-integrations.tsx` and `agent-detail.tsx`. Remove both and let the existing page grid and padding define their width. A global layout change would also affect unrelated pages. Keep the labelled Integrations section, remove its visible heading, right-align **Connect** and center the empty state within the panel. Keep **Basics**, **Edit** and repair controls in Configuration. Allow long values to wrap.

Use the same short description in both deletion entry points, for example “This agent will no longer be available for new chats. Chat history stays in Chats.” Keep the selected name, ID, affected count and permanent read-only warning. The retained-connection screen and operator guide still explain Telegram reservations.

### Separate commands from state changes (review 8–11)

Use one **Add bot** dropdown on the Telegram list with **Add by token** and **Create managed bot**. Remove both toolbar prose variants. Put a short prerequisite next to the disabled managed option inside the menu when no manager is ready. This keeps first-time setup discoverable without a permanent banner. A value selector would add an extra submission step. Expose a start callback and eligibility from `useManagedRegistration` so the list can use a menu item and agent setup can keep its own button. Keep dialogs outside the menu, preserve request resumption and keep direct token registration with return to the originating agent.

Add a controlled `Switch` to the kit using the installed Radix package. Keep labels and decisions in the features. The two switches read different fields.

| Location                     | Saved value          | Requested change                                                                                             |
| ---------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------ |
| Bot details → Configure      | `entry.managerMode`  | Open the existing management confirmation, including token authority or affected children.                   |
| Agent details → Integrations | `connection.enabled` | Open the existing pair review, including audience and exceptions on enable and work interruption on disable. |

An optimistic toggle could imply a grant before confirmation. Keep the persisted state through review, prevent duplicate writes and refresh after completion or a conflict. Cancel sends no mutation. Do not equate manager readiness with the configured switch position. Keep connecting, ready, error, retry and diagnostic information distinct from ordinary polling. Keep unavailable and deleted agents restricted, including disable-only cleanup where applicable. **Settings** and **Disconnect** remain independent.

### Keep status visible and explanations available on demand (review 12–16, 19–20)

In `telegram-bot-table.tsx`, keep the tree and `hiddenAttention` calculation. Render the count with the manager's own **Status**. Remove only the decorative Telegram leaf icon. Preserve disclosure controls, indentation and child and request markers. Group token recovery and polling explanations under the relevant operating badge and management diagnostics under the corresponding management badge. Preserve simultaneous reasons and the distinct **Review connections** state. Keep actionable alerts on detail pages. Inline explanations previously expanded rows and obscured alignment.

Start populated **Bot details → Agents** with the read-only rows described above, retaining necessary warnings. Omit the repeated heading, idle hint and trailing chevron. With no connections, use “Choose an agent to connect to this bot.” Link “Choose an agent” to the list. A sequence of control names would become stale as labels change.

## Risks / Trade-offs

- **An action accidentally opens details** → Exercise the control itself, nested icons, disabled controls, blank cells, a text selection and portalled confirmations in pointer and keyboard tests.
- **A tooltip triggers a runtime launch** → Verify passive inspection and touch suppression separately from a single deliberate check. Preserve safe messages and never expose raw runtime output.
- **A stale review changes the wrong setting** → Keep existing IDs, revision checks, confirmation dialogs and explicit retries. Test a refresh during review and independent pairs on one bot.
- **Preview interactions drift** → Update story preparation alongside the controls and provide local results for check and switch actions. The catalog currently rejects unsupported calls.

## Migration Plan

Ship the UI Kit and dashboard together with updated stories and operator instructions. Existing links and stored data need no migration. Reverting the frontend and documentation together restores the previous controls.
