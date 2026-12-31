# Design

## Context

`Dashboard` owns the daemon snapshot and connection indicator. `client.watch` delivers records or reports a failure. A failure before the first snapshot shows a load error. A later failure leaves the last records visible. Chats subscribe separately through `client.watchConversation`. Other views use request methods on the same client. The component tests already exercise these boundaries with synthetic records.

The existing `pnpm dev:ui` server can forward API traffic to a running gateway. The dashboard reads its route from the URL hash, while dialogs and the selected runtime host use React state. These details affect both preview isolation and direct links.

## Goals / Non-Goals

- Make a typical page story a small declaration of a route, typed data and any interaction needed to reach its starting state.
- Keep the story selected while varying connection and screen size. Let application logic decide what remains visible during an interruption.
- Limit simulation to the states and actions a story demonstrates. A persistent sandbox, a second API server, hosted previews and a screenshot comparison service are outside this change.

## Decisions

### Host one catalog in the gateway workspace

Use the React and Vite integration with TypeScript configuration in `apps/gateway/.storybook`. A root command delegates to this workspace. Discover colocated `*.stories.tsx` files in the dashboard and UI Kit. Keep kit stories independent of gateway imports and group compound exports by control family. Type-check both sets of stories and the configuration. Include the dashboard stylesheet once in the preview so fonts, Tailwind, the kit theme and chat styles match the application.

Sharing one catalog keeps navigation and viewport controls consistent. A separate application would duplicate the dashboard's styles and build setup. Keep the existing Vite+ resolution and release age policy. Verify the builder against them before expanding coverage.

Isolate the preview from the gateway's Vite proxy and active worktree lookup. Retain the development server's private file restrictions, reject unhandled management paths locally and keep Storybook entries out of release builds. The [Vite builder](https://storybook.js.org/docs/builders/vite) can merge a project's Vite configuration, so verify isolation with an explicit management target as well as an empty worktree.

### Replace the client only in the preview

Use a [Storybook module mock](https://storybook.js.org/docs/writing-stories/mocking-data-and-modules/mocking-modules) for the gateway client. Match its exported types and error identities, including the errors checked with `instanceof`. Support the request methods a story uses, cancellation and cleanup, plus both live subscriptions. Fail unsupported calls locally with the operation name. Never delegate to a real client method.

Share typed fixture builders between stories and colocated tests. Use stable IDs, consistent cross-references, synthetic commands and controlled times for expiring states. Create fresh records for each story. Keep test spies and assertions out of the fixture modules. Network interception would exercise parsing and transport retries too, but requires modeling endpoints and event streams that the existing client tests already cover.

### Keep the dashboard mounted while changing globals

Use a fullscreen page decorator with one simulation per active story. Initialize the preview frame's route and fixture responses before rendering `Dashboard`. Keep the manager URL available for direct story links. Use initial interactions for local state such as opening a dialog or choosing a runtime host. Wait for the relevant UI instead of using delays. Keep navigation inside the preview and restore the route, timers and subscriptions when leaving it.

Use a [toolbar global](https://storybook.js.org/docs/essentials/toolbars-and-globals) for Backend and the built-in viewport control. Apply changes to the current simulation without keying the dashboard on the global or replaying setup. Render connection status through the normal subscription callbacks. A separate story for every connection and width combination would duplicate the same page setup.

| Backend      | Behavior                                                                                                                                    |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Connected    | Deliver the current daemon and active conversation snapshots. Serve the story's configured request results.                                 |
| Connecting   | Hold new responses and snapshots. On first load the header stays pending. After an interruption keep the last records until updates resume. |
| Disconnected | Signal failures to both subscriptions, fail new requests locally and keep the last delivered records unchanged.                             |

Use the Daemons loading story to exercise failure before any snapshot. In scenarios that require an existing conversation or open dialog, establish that state first, then apply the selected interruption. Explicitly distinguish the initial failure from losing an established connection. When switching back to Connected, release pending work only for current subscriptions and allow normal UI retries. A host marked offline in a fixture is independent of these settings.

### Make catalog maintenance part of planning

Extend `rules.tasks` in `openspec/config.yaml` alongside the existing public documentation rule. Apply it when creating or revising tasks for dashboard screens, dialogs, styles, responsive layouts, interactions, data states and shared controls, including removals. Require a dedicated checkbox naming the affected stories, what to change and what to inspect. A backend change that introduces a visible state also qualifies. Skip the checkbox when UI behavior and presentation are unchanged.

For example, a plan that changes chat permission handling can include this task.

- [ ] Update the Storybook Chats permission story to show the new pending and resolved states. Verify the available actions at mobile width and after reconnecting.

Check that the project delivers the rule through `pnpm exec openspec instructions tasks --change <name> --json` and review sample plans against the scenarios. This is a task authoring rule. A path-based CI check would miss changes driven by data and cannot judge whether an existing story covers the right state.

## Risks / Trade-offs

- **Unexpected network access.** Test the preview against a recording local target, including an unconfigured action. Verify no real requests or event streams escape.
- **State leaks or repeated setup.** Exercise direct links, switching stories and repeated connection changes with a filter or dialog open. Confirm that late callbacks cannot update the next story.
- **Examples drift from the UI.** Reuse fixtures with component tests, verify representative interactions and keep the Storybook task separate from operator documentation.

## Migration Plan

Prove one Daemons story and connection transitions first. Extend the working setup to the other pages and the UI Kit, then verify the planning rule and contributor instructions. To roll back, remove the catalog configuration, stories, development dependencies, scripts and associated task rule together. Existing development commands and stored gateway data require no migration.
