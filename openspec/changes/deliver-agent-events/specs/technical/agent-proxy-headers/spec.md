# Spec Delta

## MODIFIED Requirements

### Requirement: Exact origin application

The host SHALL apply optional headers only when request scheme, hostname and effective port exactly match the configured origin. After enrollment it SHALL also require the saved gateway origin to match. WSS SHALL use the equivalent HTTPS handshake origin on port 443. The host SHALL reject redirects while credentials are present. Actual event attempts, including retries, SHALL use verified HTTPS to the saved origin and preserve its SNI, hostname, Host and signed authority.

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

#### Scenario: Actual HTTPS retry

- **WHEN** the actual Host sender retries a pending event after a timeout or temporary response
- **THEN** each attempt carries the same saved bytes and origin-bound optional headers with a fresh signature and nonce
- **AND** TLS validation remains enabled, redirects cannot forward credentials, and proxy values never enter bodies, receipts, storage, logs or errors

### Requirement: Protected protocol fields and secrecy

The host SHALL reject case-insensitive attempts to override authority, signature, digest, content type/encoding, content length, transfer framing, connection or WebSocket handshake fields. It SHALL keep configured values out of request bodies, tunnel frames, event payloads, logs and errors.

#### Scenario: Reserved field or diagnostic failure

- **WHEN** a configured header conflicts with a protected field or a request fails
- **THEN** the request is rejected locally or reports a neutral error without exposing a configured value

#### Scenario: Complete generated event headers

- **WHEN** the actual HTTPS sender adds Host, signature, digest, Content-Type, Content-Length and connection fields
- **THEN** it emits exactly one `Content-Type: application/json` without parameters and no Content-Encoding, rejects proxy overrides of either, and enforces one authoritative value per protected field and the final 8,192-byte header limit including delimiters before sending, preserving the 65,536-byte whole-body limit
- **AND** an over-limit proxy map or generated header set fails locally without a request or credential disclosure
