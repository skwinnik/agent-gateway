# Proposal

## Why

Enrolled agents can authenticate upgrade attempts, but the gateway currently returns an unsupported-operation response. Ledger item 08 needs a persistent outbound connection that survives gateway outages without coupling local execution to a socket's lifetime.

## What Changes

- Add explicit `agent-host tunnel --state-dir <absolute-directory>` serving with saved credentials; preserve the one-shot offline `start` command.
- Accept authenticated reverse WSS connections, with the gateway as AHP client and the Host or native agent as AHP server. Implement standard AHP 0.3.0 root initialization and ping, including fresh initialization after transport reconnect.
- Keep one current tunnel per registered identity, replace older connections safely, close tunnels after committed disable, and bound connection resources, retries and shutdown.
- Use `ws` for WebSocket transport while retaining origin-scoped proxy headers, fresh signed proof on every attempt, and self-contained packaging.
- Prove execution continuity with a test-only job owned by the Host lifecycle, real signed WSS across processes and the accepted gateway package, an independent native peer and the actual CLI.
- Update public command, protocol, lifecycle and troubleshooting documentation. Session indexing, operational capability negotiation, replay, commands, events/outbox, routing, channels and runtime drivers remain later milestones.

## Capabilities

### New Capabilities

- `business/agent-tunnels`: Explicit connection, reconnection and uninterrupted locally owned work.
- `technical/agent-tunnels`: Reverse transport, minimal AHP interoperability, replacement, resource limits and cleanup.

### Modified Capabilities

- `business/agent-registry`: Disable closes the current connection without cancelling local execution.
- `business/agent-request-authentication`: Distinguish authenticated transport establishment from unsupported event submission.
- `technical/agent-request-authentication`: Hand verified identity to upgrade acceptance while preserving bounded authentication and event rejection.
- `technical/agent-proxy-headers`: Apply scoped headers on actual WSS attempts and reconnects.
- `technical/agent-registry-enrollment`: Enrolled credentials support signed tunnels; committed disable revokes live access.
- `technical/application-boundaries`: Add the opt-in tunnel command and isolated transport acceptance without changing offline commands or dependency direction.
- `technical/administrative-access`: Extend exact packed acceptance to successful signed tunnels and the WebSocket dependency notice.
- `technical/gateway-image-delivery`: Replace the signed-tunnel unsupported-operation expectation in the minimal gateway contract.

## Impact

Gateway changes center on `agent-ingress.ts`, `serving.ts`, `registry-http.ts` and `lifecycle.ts`; Host changes center on CLI dispatch, signed-request preparation and new connection/AHP lifecycle modules. Application-local protocol modules avoid introducing another workspace dependency. Pin and bundle `ws` and its required notices, omit optional native accelerators, retain the gateway's three workspace devDependencies, unchanged `jose`, two-member tarball and two-file image context. Extend adjacent tests, process fixtures and focused `devops/` acceptance helpers; preserve existing suites. Public documentation work uses `write-public-docs` and stays limited to implemented behavior. No deployment, publication or production-service validation is required.
