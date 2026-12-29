# Spec Delta

## MODIFIED Requirements

### Requirement: Verified registry identity and revocation

Requests SHALL derive identity from the current registered certificate and retain all issuer, validity, key-binding and revocation checks. Event admission SHALL recheck eligibility and expiry transactionally.

#### Scenario: Existing registry certificate fields

- **WHEN** the verifier reads a ledger 05 agent row containing `certificate_pem`, `spki_sha256`, `id` and `disabled`
- **THEN** migration derives the indexed fingerprint from certificate DER without requiring a fingerprint column in v2, and verification checks the selected DER fingerprint, singleton issuer certificate, leaf key and SAN ID against the registry row

#### Scenario: Disabled or mismatched credential

- **WHEN** a certificate is unregistered, expired, unsuitable, mismatched to its registry key or assigned ID, or its registration is disabled
- **THEN** the request fails without a nonce admission or agent operation

#### Scenario: Re-enabled identity

- **WHEN** the registry re-enables an unchanged identity and that certificate remains valid
- **THEN** a newly signed request can authenticate under the same ID

#### Scenario: Event eligibility changes during verification

- **WHEN** disable/re-enable, a changed credential or expiry invalidates the verified eligibility before event admission
- **THEN** the old request cannot commit or return a receipt; a fresh request under the restored same registration may proceed

#### Scenario: Complete credential binding checks

- **WHEN** an enrolled credential is used for tunnel or event admission
- **THEN** The gateway SHALL derive agent ID only from the registered leaf certificate selected by its DER SHA-256 fingerprint `keyid`. It SHALL validate the issuer, purpose, validity, SAN ID and SPKI SHA-256 binding to the current registry row. It SHALL read durable disabled state for every attempt; disable revokes request authority until re-enable of the same identity. Event nonce admission and acceptance SHALL each recheck the same eligibility incarnation, credential binding and current proof/leaf/issuer expiry inside their own transaction.

### Requirement: Fresh bounded proof and durable replay admission

Fresh bounded proofs SHALL receive atomic durable nonce admission at most once per certificate. Replay protection SHALL survive restart and distinguish invalid proof, ineligibility and retryable capacity or storage failure.

#### Scenario: Concurrent or restarted reuse

- **WHEN** two requests use the same certificate and nonce concurrently, or one repeats after restart
- **THEN** at most one nonce admission succeeds and the other fails

#### Scenario: Unavailable replay store

- **WHEN** durable nonce admission cannot commit
- **THEN** the gateway withholds authentication success and any successful operation response, returning bounded retryable 503 when a response is possible

#### Scenario: Replay store saturation

- **WHEN** all 10,000 retained nonce slots are in use or admission would exceed storage capacity
- **THEN** event requests receive retryable 503 without application admission; expired rows alone may be reclaimed and no live proof becomes reusable

#### Scenario: Nonce survives application rejection

- **WHEN** a nonce commits but event validation, capacity or persistence later rejects or becomes uncertain
- **THEN** the admitted proof remains spent through its existing validity window across restart; retries require fresh proof

#### Scenario: Complete proof freshness and replay bounds

- **WHEN** a signed proof is evaluated for durable nonce admission
- **THEN** The gateway SHALL reject proofs created more than five minutes ago, more than 30 seconds in the future, already expired, or expiring more than five minutes after creation. A nonce SHALL be 32 random bytes encoded as unpadded base64url and SHALL be admitted atomically once per certificate after verification. Admission SHALL survive restart through the complete validity window and fail closed on storage error while classifying operational failures as retryable. Duplicate nonce, ineligible registration and replay capacity SHALL be distinct outcomes; no boolean false SHALL conflate duplicate proof with the 10,000 live nonce limit.

### Requirement: Bounded authentication ingress and unsupported operations

Agent ingress SHALL enforce bounded headers, event bytes, concurrency and authentication time. Valid proof SHALL enter the appropriate tunnel or event contract; only committed event acceptance permits a receipt. Temporary operational failures SHALL remain retryable.

#### Scenario: Real bounded request

- **WHEN** a local client sends a valid signed upgrade attempt or event POST through the actual gateway HTTP boundary
- **THEN** proof and nonce checks run; a valid WebSocket handshake can upgrade for the verified registry identity while an event POST proceeds to bounded validation and durable acceptance, returning a receipt only after commit

#### Scenario: Excess or stalled request

- **WHEN** header size, event body size, active verification count or deadline is exceeded
- **THEN** the request ends within a finite bound without an agent operation or replay-store write

#### Scenario: Upgrade verification overload

- **WHEN** a tunnel upgrade arrives while all 64 verification slots are occupied
- **THEN** the gateway returns bounded HTTP 503 as retryable overload, not authentication denial, without nonce admission or live replacement
- **AND** tunnel capacity overload also returns 503 under `technical/agent-tunnels`; event verification saturation also returns 503 without nonce or event admission, and valid events follow durable acceptance

#### Scenario: Durable admission precedes upgrade

- **WHEN** nonce admission cannot commit or the request is cancelled before admission
- **THEN** no 101 or live tunnel is produced
- **AND** a committed admission followed by a failed handshake remains consumed across restart

#### Scenario: Operational exception inside verification

- **WHEN** a registry lookup or other verifier dependency has a temporary operational failure, including one swallowed by a signature-library catch
- **THEN** the typed operational outcome reaches ingress as retryable 503, without successful nonce or event admission and without masquerading as invalid credentials
- **AND** malformed proof, bad digest and genuine credential rejection remain neutral denials, and tunnel authority is never granted on failure

#### Scenario: Total event processing limit

- **WHEN** a bounded event passes authentication
- **THEN** application persistence and response remain within ten seconds of ingress, authentication stays within five seconds, cancellation cannot emit a false success, and no transaction waits on network
- **AND** event media follows `technical/agent-event-delivery`: exactly one application/json Content-Type without parameters and no Content-Encoding; unsupported or ambiguous media gets empty 415 before nonce admission
- **AND** event requests retain their shared admission slot through response/cleanup; at most 64 admitted requests can retain event buffers or pending persistence, with no unbounded post-verification queue

#### Scenario: Complete ingress limits and operation boundary

- **WHEN** a tunnel upgrade or event POST reaches configured agent authentication
- **THEN** The gateway SHALL cap request headers at 8,192 bytes including delimiters and generated fields, entire event bodies at 65,536 UTF-8 bytes including JSON overhead for both declared and chunked input, concurrent agent verifications at 64 and total authentication time at five seconds. Invalid proof SHALL receive a bounded neutral denial. A valid upgrade proof SHALL permit transport acceptance under `technical/agent-tunnels` only after committed nonce admission and current registration checks. Valid event proof SHALL enter `technical/agent-event-delivery`; only committed event acceptance permits a receipt. Temporary verifier, registry/replay storage and capacity failures SHALL return retryable 503 rather than 403.
