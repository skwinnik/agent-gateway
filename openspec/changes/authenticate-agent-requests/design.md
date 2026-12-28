# Design

## Context

See [proposal.md](proposal.md). Ledger 05 defines the existing enrollment contract. Serving uses `GATEWAY_AGENT_ORIGIN` as a canonical HTTPS DNS origin without a port and requires complete administrative configuration plus a configured writable gateway store. The exact registration route is `POST /api/agent/register`; the Agent Host persists a P-256 private key, origin, assigned ID, certificate chain and issuer fingerprint in its role-specific v2 store. The gateway registry is v2. These are existing interfaces to extend. `technical/agent-request-authentication` and `technical/agent-proxy-headers` own this change's lasting constraints.

## Goals / Non-Goals

**Goals:** Authenticate bounded real requests through the gateway's raw HTTP boundary, retain nonce decisions durably, and support origin-bound proxy headers on the existing enrollment flow and later request attempts. Preserve administrative Access isolation and exact package acceptance.

**Non-Goals:** WebSocket service, AHP state, event parsing, persistence, delivery, deduplication or receipts. A successful authentication result is internal until a later change implements the operation.

## Decisions

### Signature profile and library gate

Use a maintained RFC 9421 library for component derivation, canonicalization, signing and verification, with Node crypto/WebCrypto for standard SHA-256 digest and P-256 key operations. Before pinning a package, prove in local request fixtures that it handles the exact `agent` label, `ecdsa-p256-sha256`, required components, certificate fingerprint `keyid`, signature parameters and proxy-preserved authority on both Node 24 client and server paths. Review release age, lockfile integrity, licenses and bundle notices. If a candidate cannot pass, select another established library; do not fill gaps with custom signature-base or ECDSA code. An ad hoc implementation would make subtle canonicalization mistakes difficult to audit.

The host signs the raw request target and configured public authority, not a forwarded or internal proxy URL. The gateway gates raw method, target and Host before library verification and rejects duplicate or ambiguous signature and digest headers. Use one exact supported profile rather than accepting arbitrary RFC 9421 component sets. Event requests carry an RFC 9530 SHA-256 `Content-Digest` over received bytes; digest comparison precedes nonce admission. See the technical authentication spec for the wire contract.

### Registry and replay boundary

Derive the lowercase SHA-256 DER fingerprint for each stored leaf certificate and resolve `keyid` against it; ledger 05 stores `agents(id, spki_sha256, certificate_pem, created_at, disabled)` and does not store a leaf fingerprint column. Load the singleton issuer certificate from `issuer`, validate its chain, client purpose, validity, SAN `urn:agent-gateway:agent:<id>` and SPKI digest binding, then verify the signature. The private issuer key stays inside the gateway store and is never needed for request verification. Read current disabled state for every attempt; the parent's disable action revokes request authority and re-enable restores it without changing credentials. Do not trust an agent ID in a body or header. Keep this verifier independent of the administrative Access verifier. The existing typed `RegistryTransaction` exposes issuer read, registry snapshot, enable/disable and link consumption, but no credential lookup; extend that transaction contract with a narrowly typed read/admission operation rather than reading raw SQLite rows from HTTP serving. Preserve the existing `POST /api/admin/registry/agents/disable` mutation and its current-state semantics.

Extend the gateway store from registry schema v2 to gateway v3 with an exact nonce table and atomic migration. Keep gateway v1-to-v2 registry migration and Agent Host v1/v2 validation intact; Telegram remains v1. Preflight must recognize only exact supported role/version schemas without changing rejected bytes or sidecars. A nonce row is keyed by certificate fingerprint and nonce, retains its expiry plus clock tolerance, and has a uniqueness constraint. Synchronous admission prunes safely expired rows, rechecks enabled state and certificate binding, inserts the nonce, and returns only after COMMIT. Do crypto and body reading before the transaction. Cap live rows at 10,000; if cleanup or commit cannot admit safely, return a neutral failure. Never retry a failed write on an uncertain connection without validated reopen. Separate in-memory caches or a standalone replay database would lose the registry-state transaction boundary and restart guarantee.

### Real HTTP boundary without operation support

Add exact agent route recognition beside gateway serving, including Node's upgrade event path. Bound headers, event bytes, active verification and one end-to-end deadline. Authenticate an eligible request, admit its nonce and return an explicit bounded unsupported-operation response; on an upgrade socket, write an ordinary HTTP error and close without sending 101. Invalid proofs receive neutral denials. This keeps the authentication seam testable over real requests while avoiding an apparent tunnel or event success. A later ledger item can replace only the post-authentication handler.

Use a local synthetic TLS edge fixture that forwards requests to the actual gateway while preserving raw Host and bytes. Isolate each real-process fixture so concurrent checks cannot share a gateway listener. Exercise both source and actual packed entry with synthetic issuer and registrations, including real upgrade attempts and POST bodies. The fixture demonstrates proxy termination and bounded transport; unit-only signature checks would miss raw-header and upgrade handling errors.

### Optional Agent Host headers

Load the optional header map before enrollment and bind it to the ledger 05 canonical HTTPS DNS origin without an explicit port. The production enrollment request uses port 443; test-only TCP dial redirection must preserve the origin Host, SNI and certificate checks. Resolve secret references locally, validate HTTP token names and values, and reject protocol-controlled names case-insensitively, including Host, Signature, Signature-Input, Content-Digest, Content-Length, Transfer-Encoding, Connection, Upgrade and WebSocket handshake fields. Compare scheme, hostname and effective port with the enrollment URL before sending; after enrollment also compare the saved origin. Apply headers to registration and to each future signed upgrade/reconnect or event attempt. Disable redirect following and keep values out of payloads and diagnostics. Proxy credentials permit transit only; the gateway still requires its own agent proof.

## Risks / Trade-offs

- [Library does not support this exact Node/RFC profile] → Require signed local fixtures and package review before adopting it; revise the choice, not the cryptographic protocol.
- [Replay table fills under valid traffic] → Bound capacity, prune only safely expired rows and fail closed at capacity.
- [Proxy rewrites signed authority or body] → Document preservation requirements and test a local TLS-terminating fixture with altered-host/body negatives.
- [Registry v2 stores no leaf fingerprint index] → Derive the unique v3 index from stored certificate DER during migration and enrollment. Verify it on reopen and check the selected leaf again for each request so lookup does not scan every certificate or replace issuer validation.
- [A schema upgrade or uncertain write fails] → Preserve v2 and v3 preflight, retire failed connections and require validated reopen before further nonce admission.

## Migration Plan

Validate the implemented gateway registry v2 schema and migrate atomically to gateway v3 before configured listener readiness. Retain the protected gateway directory, storage identity, issuer, links, agents and disabled flags; do not alter Agent Host v2 or Telegram v1. Keep unconfigured gateway behavior diskless. Validate pre-migration inspection, interrupted migration, restart recovery and rollback to the prior executable only against stores it supports; do not claim a schema downgrade. Complete all acceptance before merge.
