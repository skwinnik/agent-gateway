# Design

## Context

See [the proposal](proposal.md). In `transcript.tsx`, `Entry` places `Activity` in the preceding message's flex column. Position 1 means the call follows the first message, which usually belongs to the user. Pi can emit a generic progress row before Gateway resolves the invocation. In `mcp/invocations.ts`, Gateway knows both names, but each status update replaces the saved tool data with a generic title and status.

## Goals / Non-Goals

- Use the existing call ID and position throughout review, execution, recovery and display. Keep the two names available without querying a live catalog.
- Keep the daemon protocol, authorization, separate permission records, Telegram messages and Debug unchanged. Do not fetch Pi session files, add a payload cache or migrate historical calls.

## Decisions

### Capture the names once at Gateway

When `Invocations.call` accepts a new request, record `target.server` and the validated catalog tool's `name` in an optional `mcp` object inside the existing `turnTools.data` JSON. Save this with the initial pending activity in the same transaction as the successful `mcpCalls` insertion. Publish the change to Chats before review or dispatch. Keep the current Telegram notification points. A catalog lookup during rendering would lose the original names after a rename or removal. Model aliases can be shortened and contain generated suffixes.

Reuse the existing `gateway-mcp:` ID for the request. Upsert by turn and call ID, keeping the first position and row order when Pi has already emitted a placeholder. Preserve just the captured pair across status replacements, including denial, revocation and startup recovery. Keep the guard in `Turns.apply` against late runtime updates. Only Gateway can supply these names. Keep the existing generic fallback for unresolved or unsafe identities.

### Let Chats request structured names

The [stream contract](specs/system/turn-api/spec.md) uses `include=mcp` on the existing conversation subscription. The default v1 tool schema is strict. Adding keys unconditionally would cause older clients to reject snapshots and reconnect repeatedly. Packing both names into the title would force the dashboard to parse arbitrary display text.

Keep saved data separate from the public projection in `turns.ts`. Omit the internal pair by default on all turn responses. For opted-in snapshots and updates, extend the management tool schema with optional `mcp.server` and `mcp.remoteTool` as a pair. Keep the existing title, status and call fields. Document the option and event schemas in OpenAPI. In `events.ts`, share the same committed cursor across subscribers and serialize once per requested format. Have `watchConversation` request the option on every connection. Chats already uses this stream to reconstruct history.

### Give each MCP row its own alignment

Keep the existing position filter and stable call key in `Activity`. Align each Gateway MCP row to the start of the full message column independently of its preceding bubble. This preserves order during streaming and covers turns with no assistant text. Moving calls to the next assistant message would delay display and lose rows when the turn ends without text.

Follow [the Chats requirements](specs/domain/agent-chats/spec.md). Render the server as plain text, the tool in monospace and the status as separate secondary text, with a wrapping gap. Escape control characters with `visible` and isolate each name. Use the existing Gateway denial and uncertainty titles to display a single meaningful status such as **Declined or expired** or **Outcome unknown** in place of a generic failure. Leave unrelated runtime activity and review controls alone.

## Risks / Trade-offs

- A runtime placeholder can arrive first. Update it in place once the identity is available and never infer identity from timing or the permission ID.
- Snapshots repeat both bounded names. Keep the stored pair limited to those fields and test that arguments, results and credentials stay out of activity.
- A server or tool name may contain punctuation. Keep literal values intact and use layout for visual separation, including at mobile widths.

## Migration Plan

Ship the stream option with the bundled dashboard. Existing records need no backfill or schema migration. To roll back the UI, switch Chats back to the default stream. Retain the default projection that strips the internal pair while named rows exist, since older Gateway versions forward stored JSON directly.
