# Proposal

## Why

Operators can save a Web conversation and verify an ACP handshake, but every dashboard reply is simulated. They need to work with the selected agent in its actual workspace and keep a reliable record even when the agent process, daemon or browser restarts.

## What Changes

- **BREAKING** for the dashboard workflow. Sending a message in Chats will run the configured ACP v1 program on the bound host. Show the execution target before sending, stream real responses and tool activity, collect permission decisions and let the operator stop a turn.
- Give each conversation an independent context with at most one current agent session and one outstanding turn. Let the agent manage its context window. Restore its session when possible.
- If the session is lost, offer to continue in the same chat with fresh context. Require confirmation and send only the pending message. Retain the earlier transcript for review without forwarding it or a summary.
- Recover acknowledged progress across reloads and reconnects. Distinguish temporary failures from lost context and unknown execution outcomes. Never repeat a possibly executed prompt.
- Add documented turn operations and a conversation event stream. Preserve existing HTTP v1 contracts, including the simulation-only message endpoint, and negotiate execution separately from runtime management.
- Keep provider login on the host. Defer Telegram, gateway-provided MCP tools, attachments, model selection, shared memory and ACP v2.

## Capabilities

### New Capabilities

- `system/acp-sessions` defines live ACP v1 connections, session reuse and recovery, updates, permissions, cancellation and process cleanup.
- `system/turn-api` defines durable turn submission, observation, recovery choices and controls for management clients.

### Modified Capabilities

- `domain/agent-chats` replaces simulated dashboard exchanges with live Web turns and explains what survives a lost session.
- `system/daemon-connection` adds negotiated execution, ordered progress delivery and safe reconnection alongside existing runtime operations.

The chat delta builds on the completed `add-gateway-agents-and-chats` change. Its chat requirements must reach the main specs before this delta is synced.

## Impact

A send can incur provider charges and change files with the daemon account's permissions. Operators need a connected, execution-capable daemon, an accessible workspace and a runtime with provider access. Existing transcripts, Demo labels, permanent locks and archive choices survive the upgrade.

This affects `apps/gateway` (SQLite, management API, OpenAPI, typed client and dashboard), `apps/daemon` (process and session lifecycle) and `packages/protocol` (gateway-to-daemon messages). Reuse the installed ACP TypeScript SDK and assistant-ui. Runtime checks still stop after initialization.

Update `docs/architecture.md` and the operator guides in `public-docs/overview.md`, `public-docs/agents.md`, `public-docs/chats.md`, `public-docs/runtimes.md` and `public-docs/management-api.md`.
