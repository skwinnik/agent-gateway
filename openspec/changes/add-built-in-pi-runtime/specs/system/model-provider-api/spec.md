# Spec Delta

## Purpose

Define the management contract for provider endpoints, secrets and named keys used by Gateway-configured Pi agents.

## ADDED Requirements

### Requirement: Publish provider and key operations

Gateway SHALL expose provider management under `/api/v1/providers` and keys under `/api/v1/providers/{providerId}/keys` following `system/gateway-management-api`. Each collection MUST support GET and POST. Individual resources MUST support GET, PATCH and DELETE by stable ID. Agent associations MUST use IDs independent of display names. All results MUST use `Cache-Control: no-store`.

#### Scenario: Configure through the published API

- **WHEN** a client follows OpenAPI to create a provider and two named keys
- **THEN** each POST returns 201 with a distinct ID and reads return 200 with safe metadata
- **AND** renaming a key or replacing its value returns 200 with the same ID and deleting an unused key returns 204

#### Scenario: Prevent dangling selections

- **WHEN** a client deletes an assigned provider or key or changes authentication in a way that invalidates a current selection
- **THEN** Gateway returns 409 and preserves dependencies and previous settings atomically
- **AND** an unknown provider or a key outside the addressed provider returns 404

### Requirement: Validate effective request settings

Provider writes SHALL validate a nonblank name, absolute HTTP(S) base URL without user info, query or fragment, auth mode, custom key header and optional literal prefix, and additional name/value pairs. Key writes MUST validate a nonblank name and nonempty secret on creation or rotation. Invalid settings MUST return 400 before any change.

#### Scenario: Reject conflicting or unsafe headers

- **WHEN** a request contains names repeated with different casing, collisions with generated authentication, invalid names, line breaks, or transport overrides such as Host or Content-Length
- **THEN** Gateway rejects it without reflecting the values or saving partial updates

#### Scenario: Keep model and proxy authentication independent

- **WHEN** an operator selects a custom model key header and configures Authorization separately for the proxy
- **THEN** the two distinct fields are accepted and neither replaces the other

### Requirement: Protect stored credentials

Gateway MUST encrypt key secrets and all additional header values at rest with separately protected key material. Reads and write responses SHALL disclose only metadata, including header names and whether values exist. Secrets MUST stay out of logs, errors, events, examples, chat snapshots and client caches. Retargeting a base URL MUST NOT forward previously saved secrets to a new endpoint without explicit replacement.

#### Scenario: Change a label

- **WHEN** a provider is renamed without sending stored values
- **THEN** its header values and named credentials remain usable without being returned to the client

#### Scenario: Lose access to protected storage

- **WHEN** Gateway cannot decrypt the selected credential or a required header
- **THEN** it reports a safe configuration error before dispatch and preserves the records for recovery
- **AND** unrelated external agents and daemon registration remain available
