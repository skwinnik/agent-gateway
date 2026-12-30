# Proposal

## Why

An online daemon tells an operator that the host is reachable. The operator also needs to discover agents on that host, add an ACP adapter if needed and verify that the daemon can communicate with the selected program before trying to run any work.

## What Changes

- Give the local daemon CLI and the dashboard's per-daemon Agents view the same wizard. Let operators rescan installed commands, browse the official ACP Registry or define a custom executable with arguments and environment settings.
- Support all three Registry distribution types (`npx`, `uvx` and platform binaries) on explicit selection. Show the version, source and host prerequisites before downloading or executing anything.
- Keep reusable launch definitions in the host account's editable `~/.agent-gateway/agents.json`. Let users list, add, replace, check and remove them by stable ID without restarting the daemon.
- Check a selected program over stdio through ACP v1 `initialize`, report compatibility and close the connection. A successful check says nothing about provider access. Operators supply credentials in the actual user, service or container environment.
- Expose every dashboard operation through the versioned public management API. Route requests to the current registered daemon over its existing outbound connection. Keep setup and registration independent of agents.
- Leave sessions, prompts, tools, permission handling, provider sign-in and management login outside this change.

## Capabilities

### New Capabilities

- `domain/agent-onboarding` — Configure agents locally or through the dashboard and understand the result of a connection check.
- `system/agent-discovery` — Resolve local commands, custom entries and Registry distributions into host-owned launch definitions.
- `system/acp-connection` — Check ACP v1 compatibility and manage the short-lived agent process.
- `system/agent-management-api` — Provide the public HTTP contract for working with agents on a selected daemon.

### Modified Capabilities

- `system/daemon-connection` — Support correlated management requests on a registered connection while preserving enrollment, registration and compatibility with older peers.

## Impact

Operators can set up local agents before enrollment or configure a connected host remotely. Access to the management listener now permits running user-selected software as the daemon account. Keep the listener local or behind an authenticating reverse proxy. The gateway needs no agent database or provider credentials.

`apps/daemon` gains the wizard, Registry support and the official ACP TypeScript SDK. `packages/protocol` gains the request and response schemas. `apps/gateway` gains routing, OpenAPI operations, a typed client and the Agents view.

Add `public-docs/agents.md` for both workflows and the file format. Update `public-docs/overview.md`, `public-docs/daemon-setup.md`, `public-docs/management-api.md` and `docs/architecture.md` for access, deployment, compatibility and the boundary of the ACP check.
