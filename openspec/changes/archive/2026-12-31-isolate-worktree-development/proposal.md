# Proposal

## Why

Today `pnpm dev` shares the installed gateway's database and locks, binds fixed ports and points the developer at a daemon that uses the account's saved credentials. A second worktree cannot run independently, and testing a branch can change the user's regular installation.

## What Changes

- Start the gateway, API and live dashboard with `pnpm dev:gateway`. Print their actual local addresses and a ready-to-run `pnpm dev:daemon` hint. Keep `pnpm dev` as an alias and support the standalone `pnpm dev:ui` workflow.
- Start the foreground daemon from the same checkout with no prior build, flags or dashboard interaction. Enroll it once on first use and retain its ID, credentials and runtime settings across restarts.
- Let developers test **Add daemon** in the dashboard with a separate manual foreground connection. Its copyable command targets the issuing worktree and cannot replace the automatic daemon.
- Isolate gateway data, daemon settings, local communication and TLS trust for each worktree. Choose available loopback ports automatically and reconnect to the same gateway when ports change.
- **BREAKING** for the previous `pnpm dev` workflow only. Each checkout starts with fresh development state. The worktree gateway offers foreground onboarding only. Use the existing built `gateway serve --dev` workflow to test service installation.

## Capabilities

### New Capabilities

- `system/worktree-development` covers source launch commands, local state, listener selection, automatic enrollment and recovery across gateway restarts.

### Modified Capabilities

- `domain/daemon-onboarding` specifies the worktree dashboard's manual foreground command and the way to replace it for the same record.
- `system/daemon-service` scopes instance ownership separately for development processes and the installed daemon.
- `system/gateway-management-api` describes foreground-only creation on the internal worktree server and keeps both modes available on the distributed gateway.
- `system/runtime-discovery` scopes runtime files, checks and managed installations to the selected development daemon.

## Impact

Developers can run two gateway and daemon pairs under one OS account, stop either pair independently and reset one worktree without deleting installed data. Existing home directories stay intact. The launchers use the real account environment for external ACP tools.

Changes touch root scripts, Vite configuration, gateway startup, administration and onboarding, and daemon storage, enrollment and reconnect handling. Distributed CLIs, service identities, the shipped v1 API and the WSS protocol retain their contracts.

Update `README.md` and `docs/architecture.md` along with `public-docs/daemon-setup.md` for both workflows and reset instructions, `public-docs/management-api.md` for local addresses and launch modes, and `public-docs/runtimes.md` for isolated runtime configuration.
