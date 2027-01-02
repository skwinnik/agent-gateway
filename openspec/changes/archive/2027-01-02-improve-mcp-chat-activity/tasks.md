# Tasks

## 1. Capture the MCP identity

- [x] 1.1 In `mcp/invocations.ts` save the safe server and exact remote tool names with pending activity when Gateway accepts an invocation. Keep the existing default turn projection in `turns.ts`. Check with `mcp/invocations.spec.ts` that Ask and Allow capture only the names as new metadata and leave arguments, results and credentials out of activity.
- [x] 1.2 Preserve the pair and original position through progress, refusal, failure, uncertainty and restart. In `turns.spec.ts`, `mcp/invocations.spec.ts` and `coordinator.spec.ts` verify placeholder replacement, late Pi updates, external calls, two identical calls settling in reverse order and unchanged names after a catalog change. Confirm permission cleanup and Telegram delivery still work.

## 2. Serve named activity to Chats

- [x] 2.1 Add the optional `include=mcp` conversation stream format in `resources.ts`, `management.ts`, `events.ts` and OpenAPI. In `management.spec.ts` compare simultaneous default and opted-in subscriptions, matching cursors, snapshots after reconnect and records without names. Verify unchanged default turn responses and rejection of invalid or repeated parameters.
- [x] 2.2 Request the named format on initial connection and reconnect in `client.ts`. Verify with `client.spec.ts` that both event types retain the pair, generic rows still parse and cursor gaps still trigger a fresh snapshot.
- [x] 2.3 Use the `public-docs` skill to update `public-docs/management-api.md`. Check the example subscription, optional fields and default behavior against the published conversation event schemas.

## 3. Display calls on the agent side

- [x] 3.1 Update `Activity` in `turn-details.tsx` and its placement in `transcript.tsx` as needed. In `chats.spec.ts` verify left alignment before the first reply, between replies and without assistant text. Check that repeated calls update independently, the user remains on the right and the turn outcome appears once.
- [x] 3.2 Render separate wrapping server, tool and status values with no inserted separator or expansion control. Cover literal punctuation, generic activity, declined and uncertain outcomes in `chats.spec.ts`. Verify that only the separate pending review offers arguments and approval actions.
- [x] 3.3 Update the Storybook **Pages/Chats** stories `McpPending`, `McpDisconnected`, `McpTelegram`, `McpRefused`, `McpExpired` and `McpResolved`. Add synthetic cases for two calls before a reply and an unknown outcome without text. In `pnpm storybook` check order, left alignment, long names, spacing, status and unchanged review actions at desktop and mobile widths and after reconnecting.
- [x] 3.4 Use the `public-docs` skill to update `public-docs/chats.md`. Verify the description of agent activity and separate permission review against the resolved and pending stories.

## 4. Verify the integrated change

- [x] 4.1 Run `pnpm check`, `pnpm test` and `pnpm build` from the root. Confirm the Gateway, dashboard and existing Debug and Telegram checks pass.
