# Proposal

## Why

Today every private user reaches a bot's default agent, and a topic assigned to another agent can inherit the first agent's permissions. Operators need one place to review an agent's environment, decide who can reach it and enable each bot connection without a second activation step.

## What Changes

- Open an agent from **Agents**. Show its bot connections and recent chats under **Integrations** by default. Review and edit the name, daemon, runtime and workspace under **Configuration**.
- Register a bot once with its token under **Gateways > Telegram**. Show its verified identity, token replacement, polling health, removal and links to connected agents. Remove the bot-wide switch.
- Choose **Connect bot** on the agent's **Integrations** tab. Configure each pair independently there. Each connection owns its enabled state, private users, groups, topics, response conditions, Queue or Steer behavior and approval rights. Start new connections disabled without grants. Review the audience and topic exceptions before enabling a connection. Ordinary polling runs while at least one connection is enabled.
- Assign a private user to at most one agent per bot across all private topics. Allow one **All topics** assignment per group and one explicit assignment per topic, including General. An explicit assignment wins before checking access. Denial, disablement or an unavailable agent never sends the message to a different agent.
- Show conflicts and the effect of releasing a topic before saving. Keep independent histories and prevent pending work from following a reassignment.
- **BREAKING** Manage connections, their checks and discovery under `/api/v1/agents/{agentId}/telegram/connections`. Keep account operations, shared checks and a read-only assignment summary under `/api/v1/gateways/telegram/bots`. Remove the bot account's `enabled` field, the default agent, nested agent selectors and former bot-scoped connection and discovery routes. Bot PATCH requires `revision` and a replacement `token`. Publish the dashboard, client and OpenAPI contract together without compatibility aliases.
- Move assignments in a single update to the receiving connection. Verify the previous owner and the shared bot revision before changing either side.
- Migrate saved settings automatically. Preserve effective permissions, credentials, polling progress and conversation history without granting new access.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `domain/gateway-agents` defines the agent detail page, its integration and configuration tabs and access to recent chats.
- `domain/telegram-gateway` separates bot administration from agent-side connection settings and defines exclusive assignments, precedence and operator feedback.
- `system/telegram-management-api` defines bot accounts, agent-scoped connections, assignment previews, atomic moves, discovery and readiness.
- `system/telegram-delivery` covers routing, revalidation, isolation during edits and continuity on upgrade.
- `system/gateway-management-api` permits this specific pre-release Telegram replacement within v1.

## Impact

Operators and scripts enable each connection directly on its agent. A registered bot with no enabled connections stays idle. Existing installations retain their rules and dashboard bot links. Connections previously paused by the bot switch remain disabled after upgrade. External clients must switch to the new v1 paths and payloads. Web chats, conversation audit, agent environments, the daemon and ACP protocol keep their contracts.

Update dashboard navigation, agent and Telegram pages, management resources, Telegram processing, SQLite migration and tests in `apps/gateway`. Update `docs/architecture.md` and the agent setup, bot registration, routing, upgrade and API examples in `public-docs/overview.md`, `public-docs/telegram.md`, `public-docs/agents.md` and `public-docs/management-api.md`.
