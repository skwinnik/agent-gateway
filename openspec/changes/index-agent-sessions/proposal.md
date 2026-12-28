# Proposal

## Why

Ledger 08 establishes authenticated AHP transport but discards the state needed to discover sessions or recover observation. Ledger 09 adds a rebuildable view of agent-owned work so later consumers can distinguish current sessions, active turns and pending input without starting execution again.

## What Changes

- Index sessions by verified registration identity and opaque session URI; reconcile bounded, fully paginated discovery with interleaved root catalogue notifications.
- Recover ordinary root/session/chat subscriptions through standard AHP 0.3.0 replay or replacement snapshots when matching cached state exists, and fresh initialization/discovery otherwise.
- Observe active non-default chats and identify pending questions, approvals, result confirmations, authentication and delegated execution without answering them.
- Derive separate internal history, observation and continuation eligibility from standard declarations and validated resource state; recompute after backend and resource changes.
- Extend the actual Host protocol with discovery, subscriptions and snapshot reconnect backed by a process-owned observation source; its default empty catalogue stays valid without a runtime driver. Prove nonempty behavior through the real Host lifecycle and an independent native peer.
- Replace ledger 08's initialization-only recovery assumptions and small transport limits with bounded observation behavior; retain authentication, expiry, replacement, execution ownership and shutdown guarantees.

## Capabilities

### New Capabilities

- `technical/agent-session-index`: Rebuildable catalogue, capability projection, safe observation subscriptions and active/pending-state recovery for Host and native AHP peers.

### Modified Capabilities

- `technical/agent-tunnels`: Permit retained-state reconnect, fresh discovery, recovery-aware heartbeat and bounded session-sized protocol traffic. The delta builds on the synchronized tunnel specification from ledger 08.

## Impact

Gateway work centers on `apps/gateway/src/agent-ahp.ts`, `agent-tunnels.ts` and adjacent observation modules. Host work centers on `apps/agent-host/src/tunnel-protocol.ts`, connection/supervisor ownership and a typed local observation source. Extend adjacent behavior tests, real signed WSS fixtures and focused `devops/` acceptance modules. No new workspace dependency, database schema or durable session cache is needed; authentication nonce storage is unrelated to AHP replay.

Use the `write-public-docs` skill during implementation to revise `public-docs/reference.md`, `guides.md` and `local-development.md` for implemented recovery and limits. No business-facing discovery surface is added: Gateway API, UI, channel routing, bindings, commands, approval decisions, runtime drivers, event outbox and delivery remain later ledger items. All acceptance is isolated and pre-merge; no publication or deployment.

This is the next independent stacked PR after ledger 08, not a fold-in to that change. Before merge, verify the parent's actual synced requirement names and implementation seams; see the design's rebase checklist.
