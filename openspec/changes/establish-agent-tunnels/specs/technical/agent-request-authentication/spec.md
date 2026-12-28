# Spec Delta

## MODIFIED Requirements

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
