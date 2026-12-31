# Proposal

## Why

Operators can connect a daemon and check a runtime, but cannot yet configure a reusable assistant or inspect its conversations. Gateway-owned agents and durable Web chats let operators test the workflow and audit past activity before ACP session execution is available.

## What Changes

- Keep Daemons as the landing page. Add Agents and Chats as separate management sections, with an agent table, modal forms and a split view for chat history and the selected thread.
- Let operators create, rename, reconfigure and delete agents. Each agent selects a daemon, one of its configured runtimes and an absolute workspace on that host. Several agents can share a runtime.
- Start independent Web chats by choosing only an agent. Record the original environment, persist messages and clearly label simulated replies. Keep the agent's display name current across chats.
- Preserve history when an agent changes environment or is deleted. Permanently close affected chats to new messages. A missing daemon or runtime also makes its agents unavailable until explicitly rebound.
- Support search, filtering, chat details, renaming, archiving and manual restoration. Keep archived and read-only state independent. Only Web conversations can accept dashboard messages.
- Expose the same operations through the documented management API. Leave Telegram, external channel ingestion, instructions, tools, live ACP sessions and chat deletion out of this release.

## Capabilities

### New Capabilities

- `domain/gateway-agents` covers agent setup, environment changes, loss of a binding, recovery and deletion.
- `domain/agent-chats` covers testing, audit history, snapshots, message permissions and chat organization.
- `system/gateway-agent-api` defines gateway-level agent records, validation, operations and failures.
- `system/conversation-api` defines conversation metadata, history, message submission and simulated replies.

### Modified Capabilities

- `system/gateway-management-api` extends the atomic effects of daemon deletion to dependent agents and chats.
- `system/runtime-management-api` reconciles dependent agents after confirmed runtime removal or a successful list that shows a missing ID.

## Impact

Operators can test an agent from its row and review conversations even after the host is retired. Anyone with management access can read stored messages and workspace paths. Existing deployments need to protect those records along with their management listener and backups.

The change affects `apps/gateway`, its dashboard dependencies, storage, typed HTTP client, OpenAPI reference and tests. Existing daemon endpoints, events, launch settings and wire protocols keep their current contracts. Local removal becomes visible when a successful runtime listing shows the ID absent.

Update `docs/architecture.md` and add `public-docs/agents.md` and `public-docs/chats.md`. Update `public-docs/overview.md`, `public-docs/management-api.md`, `public-docs/daemon-setup.md` and `public-docs/runtimes.md` for navigation, management access, examples and the effects of deleting a binding.
