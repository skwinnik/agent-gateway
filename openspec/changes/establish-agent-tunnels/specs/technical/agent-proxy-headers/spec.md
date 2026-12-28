# Spec Delta

## MODIFIED Requirements

### Requirement: Exact origin application

The host SHALL apply optional headers only when request scheme, hostname and effective port exactly match the configured origin. After enrollment it SHALL also require the saved gateway origin to match. WSS SHALL use the equivalent HTTPS handshake origin on port 443. The host SHALL reject redirects while credentials are present.

#### Scenario: Origin mismatch or redirect

- **WHEN** an enrollment link, later request or redirect targets another origin
- **THEN** no configured header value is sent to that origin

#### Scenario: Signed request attempt

- **WHEN** the host prepares an upgrade attempt, reconnect attempt or event POST for the exact saved origin
- **THEN** it adds the configured proxy headers only to the HTTP request, without changing the agent signature identity

#### Scenario: Actual WSS reconnect

- **WHEN** the Host opens or reopens its WSS tunnel
- **THEN** the actual upgrade carries only the saved origin's optional headers and a newly generated signed proof, with one authoritative value for each generated handshake field
- **AND** TLS hostname and certificate validation stay enabled, redirects are not followed, and headers do not appear in frames, logs or errors
