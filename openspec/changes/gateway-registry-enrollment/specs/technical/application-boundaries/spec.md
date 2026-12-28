# Spec Delta

## MODIFIED Requirements

### Requirement: Gateway compatibility

The application split SHALL preserve all requirements of `technical/gateway-image-delivery`, including the existing minimal gateway contract and actual package validation, with only the opt-in administrative and configured enrollment exceptions defined in `technical/administrative-access` and `technical/agent-registry-enrollment`.

#### Scenario: Standalone gateway regression

- **WHEN** the isolated built gateway runs under Node 24
- **THEN** port 8080 serves exactly `ok` for `GET /healthz` and the baked lowercase full 40-character SHA for `GET /revision`, both with status 200; runtime overrides do not change either setting, other requests return 404 except the explicitly configured exact routes in `technical/administrative-access` and `technical/agent-registry-enrollment`, invalid baked revisions reject startup, and SIGINT and SIGTERM exit cleanly
- **AND** both exact probes remain unauthenticated at the gateway; administration is disabled when its settings are absent and every enabled protected request is independently verified

#### Scenario: Existing default and diagnostic behavior

- **WHEN** enrollment is unconfigured or Agent Host help and diagnostics run
- **THEN** the former route and offline command contracts remain unchanged

## ADDED Requirements

### Requirement: Explicit Agent Host enrollment command

Agent Host SHALL provide a one-shot `connect --state-dir <absolute-directory>` command that reads the enrollment link through hidden input, keeps the token out of arguments and logs, and requires protected local state. Existing no-argument, help, check and storage commands SHALL retain their offline behavior.

#### Scenario: Run source and packed host

- **WHEN** a host connects with a synthetic local gateway and restarts from the same state directory
- **THEN** the command completes with a saved identity and later startup reuses it without a new key or registration request

#### Scenario: Other commands stay offline

- **WHEN** help, storage status or a malformed diagnostic command runs with enrollment configuration present
- **THEN** its prior offline result applies without consuming input or contacting the gateway
