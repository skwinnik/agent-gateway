# Proposal

## Why

Operators can read an agent's current instructions and the final reply but cannot tell which instructions reached a particular runtime or which messages the model received. A chat may still use earlier instructions, a runtime may reuse a session, and Pi may issue a separate request to summarize history.

## What Changes

- Add an opt-in **Debug** panel in Chats for the selected Web or Telegram conversation. Operators can watch a turn already in progress or connect before sending a first message.
- Group events by turn. Show direction, timing, expandable sanitized JSON and outcomes for Gateway dispatch, ACP requests, notifications and responses, including tool activity, decisions, cancellation and errors.
- Compare the current agent settings, the chat's original instructions, actual delivery to the runtime and, for built-in Pi, the system message in each outgoing assistant request. Highlight differences and label missing evidence.
- For built-in Pi, show the final request body, provider response stream, usage when reported and finish status. Separate compaction from assistant replies. For external programs, show the available ACP exchange and identify provider traffic as unobservable.
- Stream diagnostics only while subscribed. Keep a bounded view in memory, exclude credentials and private fields, and report gaps without interrupting execution. Preserve ordinary chat history, recovery and access rules.
- Keep this feature in the application. Exclude CLI commands, trace storage, replay, inference proxies and changes to external programs.

## Capabilities

### New Capabilities

- `system/runtime-debug-api` defines the live, conversation-scoped management stream, safe event content, subscription lifetime and loss handling.

### Modified Capabilities

- `domain/agent-chats` adds live inspection and instruction comparison in a separate panel for Web and Telegram chats.
- `system/daemon-connection` negotiates diagnostic support, scopes subscriptions and isolates transient traffic from durable turn progress.
- `system/acp-sessions` exposes the observed, sanitized exchange with each live ACP program and identifies session reuse.
- `system/pi-runtime` exposes provider requests and responses at the built-in runtime's HTTP boundary.

## Impact

Operators can verify exactly where an instruction changed and inspect incoming responses without restarting the agent or repeating a request. People with management access can see sensitive conversation content while subscribed. Debug stays closed by default. Existing chat details, transcripts, Telegram messages and logs gain no diagnostic fields.

The change touches the dashboard and Storybook, Gateway's management API and OpenAPI, the shared protocol, the daemon and bundled Pi. Older peers keep their existing capabilities. No database migration or provider reconfiguration is required.

Update `public-docs/chats.md` for the live workflow and visibility limits, `public-docs/agents.md` for checking instruction versions and modes, and `public-docs/management-api.md` for the stream, trust boundary and proxy behavior.
