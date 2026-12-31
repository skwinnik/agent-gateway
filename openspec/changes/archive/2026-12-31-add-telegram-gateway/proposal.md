# Proposal

## Why

Operators can run agents from Web chats, but teammates in Telegram cannot reach them. A bot needs to distinguish private requests, conversations in shared topics and corrections to work already in progress without giving every group member access to every agent.

## What Changes

- Add **Gateways > Telegram** with multiple bots, verified write-only tokens, connection status, a default agent and independent private and group rules. Use long polling so the gateway needs no new public listener.
- Check bot readiness with actionable findings for the selected features. Let operators enter IDs or detect users, chats and topics with a one-time `/connect` code and explicit operator confirmation.
- Allow selected users in private chats. In named groups, combine all or selected topics, everyone or selected users, and all messages or mentions and replies. Allow a group or topic to select another agent.
- Keep one conversation per bot, chat and topic. Participants share a group conversation, with each message attributed to its sender. Return replies to the originating topic.
- Configure **Queue** or **Steer** independently of admission. By default, any accepted private follow-up can steer. In groups only the active request author can steer by mentioning the bot or replying to the initiating message unless the operator changes the rule. In Mentions and replies this direct reply qualifies without a tag for the author. Another participant's unaddressed reply is ignored. Queue other admitted follow-ups, including safe fallback for unsupported agents.
- Use **Who can approve in Telegram** for tool permissions, including persistent choices, and fresh-context decisions. The default is **Everyone with access**. Operators can choose **Request author only**, **Selected users** or **Nobody**. Decisions remain available through the gateway dashboard and management API. The first valid answer wins.
- Mark queued inputs with ✍️, started requests with 👀 and confirmed corrections with ⚡. Let everyone with access use `/new`, `/stop`, `/status` and `/queue` in the current chat or topic, including stopping another participant's task.
- Keep Web chat creation, sending and queue behavior intact. Start with text, excluding media handling, channel posts, guest mode and webhook hosting.

## Capabilities

### New Capabilities

- `domain/telegram-gateway` defines bot setup and readiness, access, routing, shared history, follow-ups, command rights and approval scope.
- `system/telegram-management-api` defines bot configuration, readiness checks, ID discovery, credential handling and Telegram audit data for management clients.
- `system/telegram-delivery` covers Telegram updates, identity, topic addressing, reliable admission, commands, reactions, replies and interactive decisions.

### Modified Capabilities

- `domain/agent-chats` allows Telegram configuration outside New chat and operator review and controls without a Telegram message composer.
- `system/turn-api` separates submission from controls, scopes Telegram cancellation to its turn and records follow-ups.
- `system/daemon-connection` negotiates steering while preserving existing session and runtime peers.
- `system/acp-sessions` adds optional in-turn steering with explicit delivery outcomes.

The last four deltas build on the implemented changes `add-gateway-agents-and-chats` and `add-acp-v1-chat`. Sync those in that order before syncing this change.

## Impact

A permitted Telegram user can run an agent with the daemon account's privileges and incur provider charges. Other members can see group replies. Operators need to review access and approval settings before enabling a bot and protect credentials, transcripts and backups.

This affects `apps/gateway` (dashboard, management API, storage and Telegram Bot API client), `apps/daemon` (live ACP sessions) and `packages/protocol` (negotiated steering). Existing deployments start with no configured bots.

Add `public-docs/telegram.md`. Update `public-docs/overview.md`, `public-docs/agents.md`, `public-docs/chats.md`, `public-docs/management-api.md` and `public-docs/runtimes.md` for readiness, ID discovery, access examples, routing, review rights, commands, reactions, API operations and fallback. Update `docs/architecture.md` to describe the live channel and execution path.
