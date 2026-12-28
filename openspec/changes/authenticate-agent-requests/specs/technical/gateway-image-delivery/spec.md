# Spec Delta

## MODIFIED Requirements

### Requirement: Minimal gateway

The gateway SHALL run on Node 24 at port 8080 with exact public probes and only configured administrative, registration and signed-agent exceptions. Its baked revision SHALL be immutable and validated at startup; other routes SHALL return 404. Probes SHALL remain unauthenticated at the gateway and termination SHALL be clean.

#### Scenario: Real gateway process

- **WHEN** a gateway process is tested with synthetic valid and invalid revisions
- **THEN** valid builds return the exact endpoint values despite runtime overrides, invalid builds cannot start, unknown routes return 404 and termination succeeds
- **AND** only the explicitly configured exact administrative, registration and signed-agent routes follow their respective specs, with every protected administrative request verified independently and no expansion when configuration is absent

#### Scenario: Configured registration exception

- **WHEN** the actual accepted package runs with initialized gateway registry storage and a separate configured agent origin
- **THEN** the exact registration POST remains available for that origin, probes retain their existing behavior, and unrelated targets remain 404

#### Scenario: Configured signed-agent exception

- **WHEN** the actual accepted package runs with initialized writable gateway registry storage and a separate configured agent origin
- **THEN** only exact signed tunnel and event request attempts enter agent authentication on that origin; valid proof still produces no tunnel upgrade, event acceptance or receipt
