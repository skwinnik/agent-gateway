# Spec Delta

## MODIFIED Requirements

### Requirement: No premature operation acknowledgement

Authentication SHALL NOT by itself establish a tunnel, accept an event or promise a receipt. A valid request SHALL establish a tunnel only after the transport checks in `technical/agent-tunnels`; event submission SHALL receive a receipt only after durable acceptance under `technical/agent-event-delivery`.

#### Scenario: Valid proof before transport support

- **WHEN** a valid agent requests an operation that is unavailable
- **THEN** it receives no success or receipt for that operation

#### Scenario: Valid proof with tunnel support

- **WHEN** a valid agent requests an available tunnel and passes its transport checks
- **THEN** the gateway establishes that agent's connection without acknowledging an event or starting work

#### Scenario: Event storage before receipt

- **WHEN** an authenticated agent submits an available event operation
- **THEN** only durable event acceptance permits a receipt; failed or uncertain storage cannot promise success
