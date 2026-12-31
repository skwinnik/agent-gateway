# Proposal

## Why

Operators need to decide who can reach each agent without carrying permissions across bots or topic assignments. Entering the same Telegram IDs or asking people to repeat a setup command for each rule makes that work slow and error-prone.

## What Changes

- Open an agent from **Agents**. Show its bot connections and recent chats under **Integrations** by default. Review and edit the name, daemon, runtime and workspace under **Configuration**.
- Register a bot once with its token under **Gateways > Telegram**. Show its verified identity, token replacement, polling health, removal and links to connected agents. Remove the bot-wide switch.
- Add **Gateways > Telegram > Users & Groups**. Choose a registered bot, send the one-time `/connect` command and confirm the observed user, group or topic. Save its Telegram ID and available name once for all bots and agents on this gateway, even before creating an agent. Saving an entry grants no access.
- Choose **Connect bot** on the agent's **Integrations** tab. Configure each pair independently there. Each connection owns its enabled state, private users, groups, topics, response conditions, Queue or Steer behavior and approval rights. Start new connections disabled without grants. Review the audience and topic exceptions before enabling a connection. Ordinary polling runs while at least one connection is enabled.
- Configure a new agent's Telegram connection and edit rules with dropdowns for saved users, groups and the selected group's topics. Replace manual ID fields. Offer **Add user**, **Add group** or **Add topic** inside each list, including empty lists. After confirmation select the entry in the open draft and keep other edits intact. Save the rule separately.
- Assign a private user to at most one agent per bot across all private topics. Allow one **All topics** assignment per group and one explicit assignment per topic, including General. An explicit assignment wins before checking access. Denial, disablement or an unavailable agent never sends the message to a different agent.
- Show conflicts and the effect of releasing a topic before saving. Keep independent histories and prevent pending work from following a reassignment.
- **BREAKING** Manage connections, their checks and discovery under `/api/v1/agents/{agentId}/telegram/connections`. Keep account operations, shared checks and a read-only assignment summary under `/api/v1/gateways/telegram/bots`. Remove the bot account's `enabled` field, the default agent, nested agent selectors and former bot-scoped connection and discovery routes. Bot PATCH requires `revision` and a replacement `token`. Publish the dashboard, client and OpenAPI contract together without compatibility aliases.
- Publish directory reads and independent discovery operations under `/api/v1/gateways/telegram/directory`. Keep the connection API's ID-based settings and scoped discovery contract.
- Move assignments in a single update to the receiving connection. Verify the previous owner and the shared bot revision before changing either side.
- Migrate earlier bot policies automatically as part of the connection refactor. Preserve effective permissions, credentials, polling progress and conversation history without granting new access. The directory starts empty. Do not import data from rules or conversations.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `domain/gateway-agents` defines the agent detail page, its tabs, recent chats and access to saved Telegram choices when setting up a new agent.
- `domain/telegram-gateway` defines the shared directory, adding entries from a dropdown, per-connection rules, exclusive assignments and precedence.
- `system/telegram-management-api` defines bot accounts, agent-scoped connections, assignment previews, atomic moves, directory and connection discovery, and readiness.
- `system/telegram-delivery` covers setup commands with or without an agent, routing, revalidation and continuity on upgrade.
- `system/gateway-management-api` publishes the directory alongside the pre-release Telegram replacement within v1.

## Impact

Operators and scripts enable each connection directly on its agent. A registered bot with no enabled connections stays idle. Operators can reuse a saved person in private access, group and topic audiences and approval lists. Existing installations retain their rules and dashboard bot links. A saved rule can still display an ID that has no directory entry. Connections previously paused by the bot switch remain disabled after upgrade. External clients must switch to the new v1 paths and payloads. Web chats, conversation audit, agent environments, the daemon and ACP protocol keep their contracts.

Update dashboard navigation, agent and Telegram pages, management resources, Telegram processing, SQLite storage and tests in `apps/gateway`. Update `docs/architecture.md` and the agent setup, bot registration, directory setup, rule selection, routing, upgrade and API examples in `public-docs/overview.md`, `public-docs/telegram.md`, `public-docs/agents.md` and `public-docs/management-api.md`.
