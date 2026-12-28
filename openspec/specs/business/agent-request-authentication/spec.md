# business/agent-request-authentication Specification

## Purpose

Give enrolled agents a verifiable way to prove who sent a request, while letting operators suspend that authority and preventing repeated requests from being treated as new work.

## Requirements

### Requirement: Enrolled agent proof

An agent SHALL be eligible to request a tunnel or submit an event only while its registration is enabled and its credential remains valid. The gateway SHALL attribute a request to the registered identity established by its proof, never to an identity claimed in its payload.

#### Scenario: Valid enrolled agent

- **WHEN** an enabled agent presents a valid fresh proof on an agent request
- **THEN** the gateway identifies that registered agent for the request

#### Scenario: Disabled or invalid agent

- **WHEN** an agent is disabled, its credential has expired or been revoked, or its proof is invalid
- **THEN** the request is denied without acting for that agent

### Requirement: Replay and retry outcomes

The gateway SHALL reject a reused or stale request proof across concurrent attempts and restarts. An agent SHALL be able to retry an unchanged submission with a fresh proof when a previous response is uncertain.

#### Scenario: Repeated request

- **WHEN** the same proof is presented again after its first admission, including after a gateway restart
- **THEN** the later request is denied without a second acceptance

#### Scenario: Fresh retry

- **WHEN** an agent retries the same content with a new valid proof
- **THEN** authentication can succeed independently of the earlier attempt

### Requirement: No premature operation acknowledgement

Authentication SHALL NOT by itself establish a tunnel, accept an event or promise a receipt. Until those operations are implemented, the gateway SHALL explicitly decline them even when the request proof is valid.

#### Scenario: Valid proof before transport support

- **WHEN** a valid agent requests a tunnel upgrade or submits an event before the corresponding operation exists
- **THEN** it receives no upgrade, event acceptance or receipt
