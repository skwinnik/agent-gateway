# Design

## Context

See [proposal.md](proposal.md). Ledger 05 proposes a separate configured HTTPS agent origin, an enabled registry with stable IDs and P-256 client certificates, a protected gateway store, and a locally persisted Agent Host identity. Those are prerequisites, not implemented interfaces. `technical/agent-request-authentication` and `technical/agent-proxy-headers` own this change's lasting constraints.

## Goals / Non-Goals

**Goals:** Authenticate bounded real requests through the gateway's raw HTTP boundary, retain nonce decisions durably, and support origin-bound proxy headers on the existing enrollment flow and later request attempts. Preserve administrative Access isolation and exact package acceptance.

**Non-Goals:** WebSocket service, AHP state, event parsing, persistence, delivery, deduplication or receipts. A successful authentication result is internal until a later change implements the operation.

## Decisions

### Signature profile and library gate

Use a maintained RFC 9421 library for component derivation, canonicalization, signing and verification, with Node crypto/WebCrypto for standard SHA-256 digest and P-256 key operations. Before pinning a package, prove in local request fixtures that it handles the exact `agent` label, `ecdsa-p256-sha256`, required components, certificate fingerprint `keyid`, signature parameters and proxy-preserved authority on both Node 24 client and server paths. Review release age, lockfile integrity, licenses and bundle notices. If a candidate cannot pass, select another established library; do not fill gaps with custom signature-base or ECDSA code. An ad hoc implementation would make subtle canonicalization mistakes difficult to audit.

The host signs the raw request target and configured public authority, not a forwarded or internal proxy URL. The gateway gates raw method, target and Host before library verification and rejects duplicate or ambiguous signature and digest headers. Use one exact supported profile rather than accepting arbitrary RFC 9421 component sets. Event requests carry an RFC 9530 SHA-256 `Content-Digest` over received bytes; digest comparison precedes nonce admission. See the technical authentication spec for the wire contract.

### Registry and replay boundary

Resolve `keyid` to the stored certificate fingerprint, validate the issuer chain, client purpose, validity, SAN ID and key binding against ledger 05's registry, then verify the signature. Read current disabled state for every attempt; the parent's disable action revokes request authority and re-enable restores it without changing credentials. Do not trust an agent ID in a body or header. Keep this verifier independent of the administrative Access verifier.

Extend the gateway's role-specific store after ledger 05 with an exact versioned nonce schema and atomic migration from its registry version. A nonce row is keyed by certificate fingerprint and nonce, retains its expiry plus clock tolerance, and has a uniqueness constraint. Synchronous admission prunes safely expired rows, rechecks enabled state and certificate binding, inserts the nonce, and returns only after COMMIT. Do crypto and body reading before the transaction. Cap live rows at 10,000; if cleanup or commit cannot admit safely, return a neutral failure. Never retry a failed write on an uncertain connection without validated reopen. Separate in-memory caches or a standalone replay database would lose the registry-state transaction boundary and restart guarantee.

### Real HTTP boundary without operation support

Add exact agent route recognition beside gateway serving, including Node's upgrade event path. Bound headers, event bytes, active verification and one end-to-end deadline. Authenticate an eligible request, admit its nonce and return an explicit bounded unsupported-operation response; on an upgrade socket, write an ordinary HTTP error and close without sending 101. Invalid proofs receive neutral denials. This keeps the authentication seam testable over real requests while avoiding an apparent tunnel or event success. A later ledger item can replace only the post-authentication handler.

Use a local synthetic TLS edge fixture that forwards requests to the actual gateway while preserving raw Host and bytes. Exercise both source and actual packed entry with synthetic issuer and registrations, including real upgrade attempts and POST bodies. The fixture demonstrates proxy termination and bounded transport; unit-only signature checks would miss raw-header and upgrade handling errors.

### Optional Agent Host headers

Load the optional header map before enrollment and bind it to a canonical HTTPS origin. Resolve secret references locally, validate HTTP token names and values, and reject protocol-controlled names case-insensitively, including Host, Signature, Signature-Input, Content-Digest, Content-Length, Transfer-Encoding, Connection, Upgrade and WebSocket handshake fields. Compare scheme, hostname and effective port with the enrollment URL before sending; after enrollment also compare the saved origin. Apply headers to registration and to each future signed upgrade/reconnect or event attempt. Disable redirect following and keep values out of payloads and diagnostics. Proxy credentials permit transit only; the gateway still requires its own agent proof.

## Risks / Trade-offs

- [Library does not support this exact Node/RFC profile] → Require signed local fixtures and package review before adopting it; revise the choice, not the cryptographic protocol.
- [Replay table fills under valid traffic] → Bound capacity, prune only safely expired rows and fail closed at capacity.
- [Proxy rewrites signed authority or body] → Document preservation requirements and test a local TLS-terminating fixture with altered-host/body negatives.
- [Ledger 05 interfaces differ when implemented] → Reconcile registry rows, certificate format and schema migration against the landed parent before coding.

## Migration Plan

After ledger 05 lands, validate its registry schema and migrate the gateway store atomically to the nonce-capable version on first configured writable use. Keep unconfigured gateway behavior diskless. Validate pre-migration inspection, interrupted migration, restart recovery and rollback to the prior executable only against stores it supports; do not claim a schema downgrade. Complete all acceptance before merge.
