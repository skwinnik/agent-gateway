# Application boundaries delta

## MODIFIED Requirements

### Requirement: Gateway compatibility

The application split SHALL preserve all requirements of `technical/gateway-image-delivery`, including the existing minimal gateway contract and actual package validation, with only the opt-in administrative exception defined in `technical/administrative-access`.

#### Scenario: Standalone gateway regression

- **WHEN** the isolated built gateway runs under Node 24
- **THEN** port 8080 serves exactly `ok` for `GET /healthz` and the baked lowercase full 40-character SHA for `GET /revision`, both with status 200; runtime overrides do not change either setting, other requests return 404 except the explicitly configured exact routes in `technical/administrative-access`, invalid baked revisions reject startup, and SIGINT and SIGTERM exit cleanly
- **AND** both exact probes remain unauthenticated at the gateway; administration is disabled when its settings are absent and every enabled protected request is independently verified
