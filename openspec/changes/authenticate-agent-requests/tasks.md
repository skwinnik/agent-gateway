# Tasks

## 1. Dependency and signature profile

- [x] 1.1 Check the implemented ledger 05 registry API, issuer and leaf certificate binding, Host identity, canonical origin and gateway/Host schemas against this change; carry full parent requirements and scenarios into corresponding MODIFIED deltas for route, package, credential and storage exceptions, reconcile proposal/design, run strict validation, and verify with focused adjacent synthetic enrollment, certificate and registry/reopen tests before writing the authenticator.
- [x] 1.2 Evaluate a maintained RFC 9421 library with local Node 24 signed-request fixtures for both upgrade and event profiles, including proxy-preserved authority and negative canonicalization cases; pin it only after compatibility, license, integrity and 24-hour release-age review, then verify frozen installation and notices. Do not implement signature-base or ECDSA code.

## 2. Durable replay and registry authority

- [x] 2.1 Add an exact versioned gateway nonce schema and atomic migration from ledger 05's registry store, with typed synchronous admission and bounded expiry pruning; verify adjacent tests for role isolation, preflight, interrupted migration, duplicate races, storage failure, capacity, restart and commit-before-result.
- [ ] 2.2 Extend the typed registry transaction with credential lookup, derive the leaf certificate fingerprint from its stored PEM, resolve it to a valid issuer-signed registry identity and check its current disabled state on every request; verify tests for expired, wrong-purpose, mismatched and disabled credentials, plus re-enable after validated reopen.

## 3. Gateway authentication boundary

- [ ] 3.1 Implement exact raw Host, method and target gating plus bounded RFC 9421 verification for both route shapes; verify real-process tests for valid signatures, duplicate fields, missing components, authority substitution, clock bounds, stale proofs and neutral denials.
- [ ] 3.2 Verify the signed SHA-256 event digest against the received bounded bytes before nonce admission; verify local HTTP tests for valid bytes, tampering, duplicate or unsupported digests, oversized and stalled bodies, concurrency limits and no nonce write on failure.
- [ ] 3.3 Handle the actual Node upgrade and POST boundaries so valid authenticated attempts return a bounded unsupported response; verify a local synthetic TLS edge fixture with real upgrade and POST requests, including that no 101, event success or receipt is emitted and probes/admin routes retain their prior behavior.

## 4. Agent Host and reader contract

- [x] 4.1 Add optional exact-origin header configuration to Agent Host registration and later signed request construction; verify fixture tests for enrollment, matching origin and port, mismatched link or saved origin, redirects, absent secrets, reserved names, reconnect attempts and no header values in logs or payloads.
- [ ] 4.2 Add host signing and a separate native-client fixture using its own registered P-256 key; verify interoperable real HTTP signatures, fresh-nonce retries with unchanged event bytes and no reuse of prior proof.
- [ ] 4.3 Use the `write-public-docs` skill to update relevant `public-docs/` pages for the signature profile, proxy-origin configuration, registration headers, replay/retry behavior and unsupported tunnel/event responses; verify examples against the local fixture and implementation.

## 5. Pre-merge integration

- [ ] 5.1 Run source and actual accepted packed-gateway fixtures with synthetic credentials across valid, disabled, replayed, concurrent and restarted requests; verify bounded responses, no unsupported-operation acknowledgement, exact package members, metadata and notices.
- [ ] 5.2 Run `pnpm check`, `pnpm test`, `pnpm build` and `pnpm exec openspec validate authenticate-agent-requests --strict --no-interactive` in local or pre-merge CI; verify all pass with the minimum release age and no new exclusion.
