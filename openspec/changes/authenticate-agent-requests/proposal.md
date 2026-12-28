# Proposal

## Why

The implemented and synchronized ledger 05 registry creates a durable agent identity, but possession of that identity alone cannot authenticate later requests through a TLS-terminating proxy. This change defines request proof and replay protection before tunnel and event capabilities are implemented.

## What Changes

- Add an RFC 9421 request-signature profile for tunnel upgrade attempts and event submissions, bound to the enabled registry identity and configured agent authority. Verify the event body digest before authentication succeeds.
- Add durable, atomic nonce admission and current registry disable checks so replay and revoked request authority fail across concurrent requests and restarts.
- Add optional, exact-origin Agent Host proxy headers for registration and later signed requests, with strict header validation and no credential-bearing redirects.
- Exercise bounded real HTTP requests with a local synthetic fixture. Authenticated requests to unsupported tunnel and event operations still receive no upgrade, event acceptance or receipt.
- Document the native request profile and Agent Host configuration. WSS service, AHP and event delivery remain later changes.

## Capabilities

### New Capabilities

- `business/agent-request-authentication`: Agent and operator outcomes for authenticated requests, replay rejection, revocation and unsupported operations.
- `technical/agent-request-authentication`: Signature profile, certificate and registry verification, durable nonces, bounded ingress and failure behavior.
- `technical/agent-proxy-headers`: Origin-scoped optional headers on registration and signed request attempts.

### Modified Capabilities

- `technical/administrative-access`: Preserve the exact human Access gate and add separately authenticated signed-agent routes without administrative key retrieval; retain exact packed metadata, members and notices.
- `technical/application-boundaries`: Extend only the configured gateway route exception and isolated package behavior; keep source, diagnostic and sibling application boundaries.
- `technical/gateway-image-delivery`: Extend the minimal gateway's configured route exception while preserving probes, revision, packaging and delivery constraints.
- `technical/agent-registry-enrollment`: Make enrolled credentials eligible for separate signed-request proof, while registration remains unsigned and possession alone authorizes nothing.
- `technical/durable-process-storage`: Migrate the implemented gateway registry v2 to gateway v3 for durable nonce state; preserve role isolation, preflight, durability and restart recovery.

## Impact

The planned work touches gateway ingress and process storage, Agent Host request construction, an independent native-client fixture, adjacent tests, actual packed-gateway acceptance and relevant `public-docs/` pages. A maintained RFC 9421 library must be selected only after local compatibility and release-age review. Ledger 05 exposes `GATEWAY_AGENT_ORIGIN` as canonical HTTPS DNS without a port, exact `POST /api/agent/register`, gateway registry v2, Agent Host identity v2 and the issuer/agent rows described in the design. These concrete interfaces are the starting contract for implementation. No deployment, publication, secrets or later transport and delivery work is included.
