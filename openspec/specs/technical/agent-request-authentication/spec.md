# technical/agent-request-authentication Specification

## Purpose

Define the interoperable proof, registry binding, replay admission and bounded ingress rules for enrolled agents' tunnel and event request attempts.

## Requirements

### Requirement: Exact agent request boundary

Only `GET /api/agent/tunnel` upgrade attempts and `POST /api/agent/events` on the configured agent origin SHALL enter agent authentication. The gateway SHALL require one raw Host exactly equal to the configured authority, using its canonical representation without a redundant default port, and SHALL ignore forwarded authority claims.

#### Scenario: Wrong authority or target

- **WHEN** a request has a duplicate or mismatched Host, a forwarded substitute, or another method, path or query
- **THEN** it gains no agent identity or operation access

### Requirement: RFC 9421 signature profile

Each eligible request SHALL carry one RFC 9421 signature labeled `agent`, using `ecdsa-p256-sha256`, the lowercase hex SHA-256 fingerprint of the registered certificate DER as `keyid`, bounded integer `created` and `expires`, and a fresh random nonce. The signed components SHALL include `@method`, `@authority` and `@path`; event requests SHALL also cover `content-digest`.

#### Scenario: Valid signed request

- **WHEN** a request has the required covered components and its signature verifies against the certificate selected by `keyid`
- **THEN** the gateway can proceed to current registry and replay checks

#### Scenario: Ambiguous or unsupported signature

- **WHEN** signature fields are absent, duplicated, malformed, use another label or algorithm, omit a required component, or include an unsupported component
- **THEN** authentication fails without accepting a nonce

### Requirement: Verified registry identity and revocation

The gateway SHALL derive agent ID only from the registered leaf certificate selected by its DER SHA-256 fingerprint `keyid`. It SHALL validate the issuer, purpose, validity, SAN ID and SPKI SHA-256 binding to the current registry row. It SHALL read durable disabled state for every attempt; disable revokes request authority until re-enable of the same identity.

#### Scenario: Existing registry certificate fields

- **WHEN** the verifier reads a ledger 05 agent row containing `certificate_pem`, `spki_sha256`, `id` and `disabled`
- **THEN** migration derives the indexed fingerprint from certificate DER without requiring a fingerprint column in v2, and verification checks the selected DER fingerprint, singleton issuer certificate, leaf key and SAN ID against the registry row

#### Scenario: Disabled or mismatched credential

- **WHEN** a certificate is unregistered, expired, unsuitable, mismatched to its registry key or assigned ID, or its registration is disabled
- **THEN** the request fails without a nonce admission or agent operation

#### Scenario: Re-enabled identity

- **WHEN** the registry re-enables an unchanged identity and that certificate remains valid
- **THEN** a newly signed request can authenticate under the same ID

### Requirement: Fresh bounded proof and durable replay admission

The gateway SHALL reject proofs created more than five minutes ago, more than 30 seconds in the future, already expired, or expiring more than five minutes after creation. A nonce SHALL be 32 random bytes encoded as unpadded base64url and SHALL be admitted atomically once per certificate after verification. Admission SHALL survive restart through the complete validity window and fail closed on storage error.

#### Scenario: Concurrent or restarted reuse

- **WHEN** two requests use the same certificate and nonce concurrently, or one repeats after restart
- **THEN** at most one nonce admission succeeds and the other fails

#### Scenario: Unavailable replay store

- **WHEN** durable nonce admission cannot commit
- **THEN** the gateway withholds authentication success and any operation response

### Requirement: Event body integrity

An event POST SHALL carry exactly one supported SHA-256 `Content-Digest` value covered by its signature. The gateway SHALL compare that digest with the received bounded body bytes before nonce admission; this step SHALL not parse, persist or acknowledge an event.

#### Scenario: Tampered or ambiguous body

- **WHEN** an event body differs from its signed digest, or digest fields are missing, duplicated or unsupported
- **THEN** authentication fails without consuming the nonce or accepting an event

### Requirement: Bounded authentication ingress and unsupported operations

The gateway SHALL cap request headers at 8 KiB, event bodies at 64 KiB, concurrent agent verifications at 64 and total authentication time at five seconds. Invalid proof SHALL receive a bounded neutral denial. A valid upgrade proof SHALL permit transport acceptance under `technical/agent-tunnels` only after committed nonce admission and current registration checks. Valid event requests SHALL receive 501 without event acceptance or receipt.

#### Scenario: Real bounded request

- **WHEN** a local client sends a valid signed upgrade attempt or event POST through the actual gateway HTTP boundary
- **THEN** proof and nonce checks run; a valid WebSocket handshake can upgrade for the verified registry identity while an event POST receives 501 without acknowledgement

#### Scenario: Excess or stalled request

- **WHEN** header size, event body size, active verification count or deadline is exceeded
- **THEN** the request ends within a finite bound without an agent operation or replay-store write

#### Scenario: Upgrade verification overload

- **WHEN** a tunnel upgrade arrives while all 64 verification slots are occupied
- **THEN** the gateway returns bounded HTTP 503 as retryable overload, not authentication denial, without nonce admission or live replacement
- **AND** tunnel capacity overload also returns 503 under `technical/agent-tunnels`; event saturation retains its existing denial and valid events remain 501 without acceptance or receipt

#### Scenario: Durable admission precedes upgrade

- **WHEN** nonce admission cannot commit or the request is cancelled before admission
- **THEN** no 101 or live tunnel is produced
- **AND** a committed admission followed by a failed handshake remains consumed across restart
