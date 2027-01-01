# Proposal

## Why

One person's private conversations with different agents require separate Telegram bots. Each additional bot currently requires the operator to copy another BotFather token into the gateway, including when a script manages everything else.

## What Changes

- Let an operator explicitly turn Bot Management Mode on or off for a registered bot on this gateway. Keep the first bot and existing installations unchanged until an operator opts in.
- Offer **Create managed bot** under **Gateways > Telegram** and from an agent's **Integrations** tab. Return a Telegram creation link, show the observed bot and creator for review, and register the selected bot only after separate operator confirmation. Allow cancellation and expiry.
- Fetch, verify and protect the managed bot's token on the gateway. Support explicit rotation and recovery of the current credential without exposing either token to the client.
- Publish the entire workflow in the v1 Management API and OpenAPI reference. The dashboard uses those same operations. A human confirms creation in Telegram. The manager exposes no gateway administration commands, agent directory or provisioning menu in chat.
- Preserve token registration, independent connections and all gateway access rules. A new bot starts idle. Creating the bot grants its creator no agent access. Telegram's separate bot-wide user restrictions are outside this change.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `domain/telegram-gateway` covers manager setup, creation from Telegram settings or an agent, review, recovery and local removal.
- `system/telegram-management-api` adds compatible manager, registration request and credential operations for dashboard and API clients.
- `system/telegram-delivery` covers manager events on the existing reader, including idle accounts, stale observations and isolation from agent traffic.

## Impact

Operators can create a second bot without handling its token and return to the intended agent to connect it explicitly. Scripts can run the same workflow without opening the dashboard. Existing clients retain their account and connection contracts. Each managed bot uses its own credentials, polling position and conversation history.

Update Telegram services and SQLite persistence, management routes, the typed client, OpenAPI, dashboard pages, Storybook and tests in `apps/gateway`. The integration uses outbound Telegram Bot API calls. It requires no hosted manager, public listener, daemon changes or new runtime dependency.

Update `docs/architecture.md` and the setup and API walkthroughs in `public-docs/overview.md`, `public-docs/telegram.md`, `public-docs/agents.md` and `public-docs/management-api.md`.
