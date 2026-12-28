# Spec Delta

## MODIFIED Requirements

### Requirement: Minimal gateway

The gateway SHALL run on Node 24 at port 8080. `GET /healthz` SHALL return HTTP 200 with body `ok`; `GET /revision` SHALL return HTTP 200 with the baked lowercase full 40-character Git SHA. Invalid baked revisions SHALL prevent startup; runtime overrides SHALL NOT change it. Other routes SHALL return 404 except the opt-in administrative surface and configured registration endpoint; probes SHALL remain unauthenticated at the gateway and termination SHALL be clean.

#### Scenario: Real gateway process

- **WHEN** a gateway process is tested with synthetic valid and invalid revisions
- **THEN** valid builds return the exact endpoint values despite runtime overrides, invalid builds cannot start, unknown routes return 404 and termination succeeds
- **AND** only the explicitly configured exact administrative and registration routes follow their respective specs, with every protected administrative request verified independently and no expansion when configuration is absent

#### Scenario: Configured registration exception

- **WHEN** the actual accepted package runs with initialized gateway registry storage and a separate configured agent origin
- **THEN** only the exact registration POST is added for that origin, probes retain their existing behavior, and unrelated targets remain 404
