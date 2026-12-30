# Proposal

## Why

The daemon calls a saved way to launch an ACP program an Agent, while the target architecture calls a logical assistant a Bot. Renaming them before the first stable release of these controls lets operators distinguish the assistant, its launch settings and the messaging account that receives a message.

## What Changes

- Call the daemon's saved launch definition a **Runtime**. A daemon can have multiple runtimes for the same program, each with its own ID, arguments, environment and last check.
- Call the gateway's logical assistant an **Agent**. Each agent selects one daemon and runtime, a workspace, instructions and tool grants. Several agents can share a runtime. Telegram bot accounts remain channels.
- **BREAKING** Replace the canary-only `agents` CLI, dashboard labels, HTTP resources and JSON fields, RPC methods, negotiated extension and local storage names with runtime terminology. Ship one set of names without aliases. Limit the HTTP v1 exception to this specific pre-stable replacement.
- Document how to transfer saved definitions and check results without reinstalling programs, executing them or re-enrolling the daemon. Preserve the base connection protocol and existing ACP behavior.
- Keep agent creation, routing, sessions and execution in the target architecture. This change adds no gateway assistant features.

## Capabilities

### New Capabilities

- `domain/runtime-onboarding` covers the operator experience for configuring runtimes locally and remotely.
- `system/runtime-discovery` covers discovery, installation and the host's runtime file.
- `system/runtime-management-api` covers the seven daemon-scoped runtime operations.

### Modified Capabilities

- `domain/agent-onboarding` moves in full to `domain/runtime-onboarding`.
- `system/agent-discovery` moves in full to `system/runtime-discovery`.
- `system/agent-management-api` moves in full to `system/runtime-management-api`.
- `domain/daemon-onboarding` distinguishes runtime readiness from connectivity and names the gateway's agent bindings.
- `system/acp-connection` distinguishes the runtime ID from identity reported by the ACP program.
- `system/daemon-connection` negotiates the runtime management extension independently of registration.
- `system/gateway-management-api` records the one-time exception to v1 compatibility.

## Impact

Operators use **Runtimes** and `agent-gateway-daemon runtimes`. Canary users must transfer their files, update scripts and proxy settings, and upgrade both peers for remote management. External clients use `/api/v1/daemons/{daemonId}/runtimes` and `runtimeId`. Daemon enrollment, deletion, events and service controls retain their contracts.

Update `apps/daemon`, `apps/gateway`, `packages/protocol`, their tests and `docs/architecture.md`. Move `public-docs/agents.md` to `public-docs/runtimes.md` and update `public-docs/overview.md`, `public-docs/daemon-setup.md` and `public-docs/management-api.md` with the new names, upgrade steps and examples.
