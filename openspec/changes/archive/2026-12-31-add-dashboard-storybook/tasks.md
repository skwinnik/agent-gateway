# Tasks

## 1. Require Storybook updates in OpenSpec plans

- [x] 1.1 Extend `rules.tasks` in `openspec/config.yaml` to require a dedicated Storybook checkbox when a new or revised change adds, changes or removes dashboard or UI Kit presentation or behavior. Require the affected pages or controls, the states to add, update or retire and how to verify them. Omit the checkbox for changes with no UI effect. Run `pnpm exec openspec instructions tasks --change add-dashboard-storybook --json` and confirm both the Storybook rule and the existing public documentation rule are present.
- [x] 1.2 Document the planning rule in `AGENTS.md` with an example of a specific Storybook checkbox. Check the guidance against the catalog spec's chat error, shared selector, removed dialog and logging examples. Confirm a change affecting both UI and operator documentation gets two independent tasks.

## 2. Run an isolated Storybook preview

- [x] 2.1 Add the root `pnpm storybook` command, development dependencies and TypeScript React/Vite configuration for dashboard and UI Kit stories. Keep the workspace Vite+ override and release age policy. Verify a frozen install and type checking of both story locations and the configuration.
- [x] 2.2 Load the dashboard stylesheet once and add a first UI Kit Button story. Start Storybook without a gateway, daemon or application build. Verify the control renders with the dashboard font, theme and disabled styling.
- [x] 2.3 Isolate Storybook from the gateway proxy and worktree lookup while preserving private file restrictions. Add tests for an explicit `GATEWAY_MANAGEMENT_URL`, an unhandled API route and a private file request. Verify a recording local target receives no requests and `pnpm dev:ui` retains its existing behavior.
- [x] 2.4 Add the launch command and direct link workflow to `README.md`. Follow the instructions from the repository root and verify the Button story opens after a reload.

## 3. Exercise connection changes in the real dashboard

- [x] 3.1 Implement the preview-only client replacement and typed daemon fixtures shared with dashboard tests. Add colocated tests for fresh data per story, error identities, simulated writes, unsupported calls, cancelling pending requests and unsubscribing from both live streams. Verify no operation falls through to the real client.
- [x] 3.2 Render `Dashboard` in the preview with the initial route and scenario set before mount. Add the Backend toolbar and desktop, tablet and mobile viewports. Verify changing globals preserves the mounted story, while selecting another story resets the route, timers and fixture state.
- [x] 3.3 Add Storybook Daemons stories for loading, initial failure, empty and mixed host states. Test failure before a first snapshot and disconnection after filtering online hosts. Verify stale rows retain their status, reconnecting clears the warning and the filter survives.
- [x] 3.4 Add the Add daemon, Waiting for connection and Delete confirmation stories and empty and populated Runtimes views. Open each through its own link, verify the expected dialog or host is selected, and confirm a simulated deletion has no effect after reopening the story.
- [x] 3.5 Document the preview client, shared fixtures and the distinction between initial loading and interrupted updates in `docs/architecture.md`. Verify the example against the running Daemons stories.

## 4. Cover the remaining pages and shared controls

- [x] 4.1 Add Storybook Agents stories for empty and populated lists, creation, details, configuration and unavailable bindings. Reuse typed examples with agent tests and verify direct links select the intended agent even with duplicate names.
- [x] 4.2 Add Storybook Chats stories for an empty list, conversation history, a streaming reply, a permission request and a failed turn. Test an interruption and recovery with a conversation open. Verify the header and transcript respond together, history remains visible and old events cannot reach another chat.
- [x] 4.3 Add Storybook Telegram stories for empty and populated bots, connection settings and the Users & Groups directory, including a failed read. Verify direct links and retry behavior with synthetic data and no account credentials.
- [x] 4.4 Complete UI Kit stories for the public control families in `packages/ui-kit/src/index.ts`, grouping compound parts. Compare the catalog with the exports and exercise disabled states, long labels, keyboard selection, Escape and focus return inside a dialog at mobile width.
- [x] 4.5 Add a story authoring example to `packages/ui-kit/README.md` and a page example to `docs/architecture.md`. Verify both match colocated stories, use public kit imports and explain where to add fixtures or change an existing state.

## 5. Verify the integrated catalog

- [x] 5.1 Run `pnpm check`, `pnpm test` and `pnpm build`. Confirm the gateway's release output excludes preview entries, fixtures and the mock client, and the existing development commands still use the real client.
- [x] 5.2 Start `pnpm storybook` with the backend stopped. Open direct links for all page families and the UI Kit, change the viewport and Backend settings across stories, and check the browser for unexpected management traffic or uncaught errors. Record the observed results.

## Verification results

- The frozen install, both workspace TypeScript checks, `pnpm check`, all 636 tests and `pnpm build` passed. The dashboard bundle and standalone development server used the real event client. The release output contained no Storybook entry, sample record IDs or mock client.
- Chrome opened all 25 page stories and 20 UI Kit stories by direct link without management requests or uncaught errors. All 25 pages also opened with the disconnected setting at 390 px.
- Switching Backend preserved the daemon filter and last known rows. The mobile viewport and backend selection carried across stories. The chat header and transcript recovered together, including when opening a disconnected permission prompt directly.
- Reloading the deletion story restored the original synthetic host. Retrying the failed Telegram directory read displayed the example group. Keyboard selection and Escape worked inside the mobile dialog, with focus returning to the selector.
