# Proposal

## Why

When an agent calls an MCP tool before its first reply, Chats places the activity under the operator's message on the right. Two calls to the same server can both read simply "MCP completed", leaving the operator unsure who acted or which tool ran.

## What Changes

- Place MCP activity on the left with the agent, preserving the order of messages and calls even when the agent sends no text.
- Show the server name, exact remote tool name and live status as three separate values. Use spacing and wrapping without a middle dot or other separator.
- Keep one compact, read-only row per call. Save only the two names alongside existing activity metadata for new calls. Keep arguments and results out of activity history and provide no expansion control.
- Preserve the separate permission review, Debug and Telegram delivery behavior. Leave existing records untouched.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `domain/agent-chats` covers attribution, position and contents of MCP activity in the dashboard.
- `system/turn-api` covers the safe identity of a Gateway MCP call in conversation snapshots and live updates.

## Impact

Operators reviewing Web or Telegram conversations in Chats can tell which service and tool the agent used, including after reopening the thread. Gateway already resolves both names during invocation. The change affects its activity records, management stream, dashboard client, transcript, tests and Chats stories. It requires no new runtime capability, payload storage or historical backfill.

Update `public-docs/chats.md` for the agent-side activity row and `public-docs/management-api.md` for the optional MCP names in the conversation stream.
