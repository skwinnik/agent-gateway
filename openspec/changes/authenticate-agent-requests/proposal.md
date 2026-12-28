# Proposal

## Why

Enrollment in `gateway-registry-enrollment` creates a durable agent identity, but possession of that identity alone cannot authenticate later requests through a TLS-terminating proxy. This change defines request proof and replay protection before tunnel and event capabilities are implemented.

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

Ledger 05's proposed enrollment contract is a dependency. Align the route exceptions in `technical/administrative-access`, `technical/application-boundaries` and `technical/gateway-image-delivery`, the credential scope in `technical/agent-registry-enrollment` and the schema in `technical/durable-process-storage` after the parent specs synchronize. Keep those changes out of the parent PR.

## Impact

The planned work touches gateway ingress and process storage, Agent Host request construction, an independent native-client fixture, adjacent tests, actual packed-gateway acceptance and relevant `public-docs/` pages. A maintained RFC 9421 library must be selected only after local compatibility and release-age review. No deployment, publication, secrets or later transport and delivery work is included.
