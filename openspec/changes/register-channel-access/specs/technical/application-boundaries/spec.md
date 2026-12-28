# Spec Delta

## MODIFIED Requirements

### Requirement: Gateway compatibility

The application split SHALL preserve all requirements of `technical/gateway-image-delivery`, including the existing minimal gateway contract and actual package validation, with only the opt-in administrative, configured enrollment, configured signed-agent and configured channel exceptions defined in `technical/administrative-access`, `technical/agent-registry-enrollment`, `technical/agent-request-authentication`, `technical/channel-registration` and `technical/destination-access`.

#### Scenario: Standalone gateway regression

- **WHEN** the isolated built gateway runs under Node 24
- **THEN** port 8080 serves exactly `ok` for `GET /healthz` and the baked lowercase full 40-character SHA for `GET /revision`, both with status 200; runtime overrides do not change either setting, other requests return 404 except the explicitly configured exact routes in `technical/administrative-access`, `technical/agent-registry-enrollment`, `technical/agent-request-authentication`, `technical/channel-registration` and `technical/destination-access`, invalid baked revisions reject startup, and SIGINT and SIGTERM exit cleanly
- **AND** both exact probes remain unauthenticated at the gateway; administration is disabled when its settings are absent and every enabled protected request is independently verified

#### Scenario: Existing default and diagnostic behavior

- **WHEN** enrollment is unconfigured or Agent Host help and diagnostics run
- **THEN** the former route and offline command contracts remain unchanged

#### Scenario: Signed request exception is isolated

- **WHEN** the gateway serves with an agent origin and writable registry store
- **THEN** only exact signed-agent routes enter agent authentication; probes, offline diagnostics and unrelated routes preserve their prior behavior

#### Scenario: Channel exception is isolated

- **WHEN** the gateway serves with configured channel origin and writable gateway v4 storage
- **THEN** only the exact adapter access check enters bearer authentication; public probes, offline diagnostics and unrelated routes preserve their prior behavior
