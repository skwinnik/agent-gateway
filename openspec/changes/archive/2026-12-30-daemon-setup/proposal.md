# Proposal

## Why

Operators need to run the daemon from a terminal, in a container without a TTY, or as a background service. Trying the daemon first and installing it later should take one enrollment.

## What Changes

- Let a gateway operator create a named daemon and copy a `run` or `setup` command with the WSS endpoint and an expiring, single-use token.
- Start the daemon in the foreground with `run`, even with closed stdin and no TTY. Send logs to standard streams and shut down cleanly on `SIGINT` or `SIGTERM`.
- Install and start a per-user LaunchAgent on macOS or a systemd system service on Linux with `setup`. Allow one active instance per OS user on each host across both modes.
- Exchange the token once. Both commands save the same daemon ID, revocable key, endpoint and optional host-supplied proxy headers. After stopping one mode, start the other without a fresh token.
- Authenticate, register and reconnect through the same outbound connection protocol in either mode. Support replacement credentials for the same identity.
- Provide local controls to inspect the daemon, read logs and manage the installed service.
- Correct the workspace boundary in the architecture. The gateway supplies an existing absolute working directory when a session starts. Setup collects no workspaces. Agent execution, session management and MCP remain separate work.

## Capabilities

### New Capabilities

- `domain/daemon-onboarding` — Operator outcomes for connecting a host, monitoring its availability and restoring its existing identity.
- `system/daemon-service` — Host CLI, foreground execution, service lifecycle, account isolation and shared persistent configuration.
- `system/daemon-connection` — Enrollment, authentication, registration, proxy headers and reconnect behavior over WSS.

### Modified Capabilities

## Impact

Operators with Node.js and npm can use `run` without administrative privileges or an interactive terminal. A container can reuse the saved daemon identity by mounting its configuration directory on a persistent volume.

On macOS, users can install and manage the LaunchAgent over SSH without sudo while signed in to the desktop. It runs during their graphical session and starts at subsequent logins. Linux retains system service administration privileges for installation and starts the daemon at boot.

The change introduces `apps/daemon`, the daemon management and connection endpoints in `apps/gateway`, and the first shared contract in `packages/protocol`. It needs a distributable CLI, durable gateway records, a WebSocket transport and OS service integration.

Update `docs/architecture.md` and `public-docs/overview.md`. Add `public-docs/daemon-setup.md` for terminal and container use, switching to a service, proxy configuration, service management, credential replacement and troubleshooting.
