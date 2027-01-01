# Proposal

## Why

When an agent writes a progress note, runs two tools and replies, Telegram users see both texts joined together after the turn ends. Chats already shows the two messages and both calls in order, while Telegram gives the user no indication that work continues between replies.

## What Changes

- Show assistant text as it arrives. Update each reply in place and give the next reply its own message, even when both belong to the same request.
- Show consecutive tool calls together in one updating message between replies. Give each call one line with only the action type and current status in private chats, groups and topics.
- Show Telegram's typing indicator while the agent prepares, writes or runs tools. Pause it while a decision is needed and stop refreshing it when work ends.
- Preserve the original bot, chat, topic and request throughout delivery. Keep partial progress visible on interruption and report the outcome once. Never resend the whole transcript at completion.
- Keep existing permission prompts, reactions, queue and steering behavior. A progress line cannot authorize an operation.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `domain/telegram-gateway` defines how participants follow replies, tool activity and typing during a request.
- `system/telegram-delivery` extends ordered result delivery to live sends, edits, safe tool summaries and temporary typing signals, including recovery after interruptions.

## Impact

A short turn with two replies separated by two calls produces three visible bot messages. The middle message changes as the calls progress. Participants can follow the work without opening Chats. They may see partial text even if the request later fails or stops.

The gateway's Telegram delivery queue, SQLite storage, turn progress handling and polling workers change. Existing Chats delivery details can show multiple deliveries per request. Keep the dashboard controls, management response shapes, daemon protocol and agent execution unchanged. No new dependency or configuration is needed.

Update [the Telegram guide](../../../public-docs/telegram.md) with the three-message example, privacy limits, typing behavior and how to interpret interrupted delivery.
