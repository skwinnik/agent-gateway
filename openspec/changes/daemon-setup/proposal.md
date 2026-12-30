# Proposal

## Why

An operator needs to bring a remote host online from a single SSH session and leave it running after logout. The architecture calls for an outbound connection, but the project has no way to provision a daemon, authenticate it, or keep it running across reboots.

## What Changes

- Let a gateway operator create a named daemon and copy one setup command containing the WSS endpoint and an expiring, single-use token. Support replacement credentials for the same daemon identity.
- Install and start the daemon in one invocation on macOS and Linux. Run one instance per OS user on each host as a system service under that user's account.
- Accept optional reverse proxy headers on the host. Use them for setup and subsequent connections without adding proxy settings to the gateway.
- Exchange the setup token for a revocable daemon key, authenticate and register the service, and recover from network interruptions. Report when the gateway actually sees the daemon online.
- Provide local controls to inspect, run, start, stop, restart and remove the service, and to read its logs.
- Correct the workspace boundary in the architecture. The gateway supplies an existing absolute working directory when a session starts. Setup collects no workspaces. Agent execution, session management and MCP remain separate work.

## Capabilities

### New Capabilities

- `domain/daemon-onboarding` — Operator outcomes for connecting a host, monitoring its availability and restoring its existing identity.
- `system/daemon-service` — Host CLI, system service lifecycle, account isolation and persistent local configuration.
- `system/daemon-connection` — Enrollment, authentication, registration, proxy headers and reconnect behavior over WSS.

### Modified Capabilities

## Impact

Operators will need a supported host with Node.js, npm and permission to install a system service. They can close SSH after setup and check service health separately from gateway connectivity.

The change introduces `apps/daemon`, the daemon management and connection endpoints in `apps/gateway`, and the first shared contract in `packages/protocol`. It needs a distributable CLI, durable gateway records, a WebSocket transport and OS service integration.

Update `docs/architecture.md` and `public-docs/overview.md`. Add `public-docs/daemon-setup.md` for installation, proxy configuration, service management, credential replacement and troubleshooting.
