# technical/agent-proxy-headers Specification

## Purpose

Let an Agent Host pass an access proxy on its configured gateway origin without exposing proxy credentials to another origin or weakening agent request authentication.

## Requirements

### Requirement: Optional origin-bound header configuration

The Agent Host SHALL accept an optional map of HTTP header names to resolved secret values bound to one configured canonical HTTPS DNS origin without an explicit port, matching the ledger 05 Agent Host enrollment origin. It SHALL validate the origin, names and nonempty values before a network request. A missing referenced secret SHALL fail locally, and an empty map SHALL remain valid.

#### Scenario: Configured registration

- **WHEN** a host enrolls at the exact configured origin with a valid header map
- **THEN** it sends those headers on registration, including the first enrollment request

#### Scenario: Missing value or invalid name

- **WHEN** a configured value is missing or a header name or value is invalid
- **THEN** the host sends no request containing that map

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

### Requirement: Protected protocol fields and secrecy

The host SHALL reject case-insensitive attempts to override authority, signature, digest, content length, transfer framing, connection or WebSocket handshake fields. It SHALL keep configured values out of request bodies, tunnel frames, event payloads, logs and errors.

#### Scenario: Reserved field or diagnostic failure

- **WHEN** a configured header conflicts with a protected field or a request fails
- **THEN** the request is rejected locally or reports a neutral error without exposing a configured value
