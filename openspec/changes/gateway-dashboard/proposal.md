# Proposal

## Why

Operators currently need a shell on the gateway host to create a daemon and its ID to check a single connection. They need a browser workflow for connecting hosts and a public API that lets scripts and other clients perform every management operation the dashboard offers.

## What Changes

- Ship a Daemons dashboard with the gateway. Show all known daemons, including those created through the CLI, and update connection states as hosts register, disconnect and return.
- Let an operator name a daemon, choose `run` or `setup`, copy the expiring command and watch the same record come online.
- Make the versioned public management API the contract for every current and future dashboard operation. Start with daemon creation, list, detail and live events. Publish OpenAPI and interactive documentation with the gateway.
- Serve the dashboard and API together on a separately configurable management listener. Start on loopback by default, with no management login. The daemon endpoint keeps its existing authentication and registration protocol.
- Keep the local CLI available. Replacement commands and revocation remain CLI operations in this change. Agent execution, messaging and integrations are outside this scope.

## Capabilities

### New Capabilities

- `system/gateway-management-api` — Public API coverage for dashboard operations, access boundaries, versioned HTTP contracts, credential handling and live updates.

### Modified Capabilities

- `domain/daemon-onboarding` — Let operators provision a host from the dashboard or an external client, copy the selected command and follow the connection alongside other daemons.

## Impact

Operators can onboard a host without opening a shell on the gateway. Anyone who can reach the management listener can view the fleet and issue enrollment commands. Deployments must keep this listener within a trusted network boundary.

`apps/gateway` gains a React client, a management HTTP server and a shared set of operations for the API and CLI. The existing npm package and Docker image include the dashboard and API documentation. The daemon, its saved credentials, the WSS protocol and existing gateway records remain compatible.

Update `docs/architecture.md` and `public-docs/overview.md`. Extend `public-docs/daemon-setup.md` with the dashboard workflow and recovery steps. Add `public-docs/management-api.md` for connectivity, exposure risks, the API reference and examples for external clients.
