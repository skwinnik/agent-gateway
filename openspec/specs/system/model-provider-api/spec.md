# system/model-provider-api Specification

## Purpose

Define the management contract for provider endpoints, model lists, secrets and named keys used by Gateway-configured Pi agents.

## Requirements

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

### Requirement: List models for one daemon and provider

Gateway SHALL publish `POST /api/v1/providers/{providerId}/models` in OpenAPI under `system/gateway-management-api`. It MUST accept only `daemonId` and `keyId`, with null required for no-key authentication. It MUST use the saved provider settings and the selected daemon under `system/daemon-connection`. Responses MUST use `Cache-Control: no-store`. Listing MUST require no agent or model and MUST NOT change saved settings.

#### Scenario: List before creating an agent

- **WHEN** a client requests models with a named key and the provider lists `team/chat`, `team/fast` and `team/chat` again
- **THEN** Gateway returns HTTP 200 with `{"models":["team/chat","team/fast"]}`
- **AND** the response omits provider metadata, credentials, headers and raw upstream content

#### Scenario: List with no model key

- **WHEN** a client supplies `keyId: null` for a no-key provider with additional proxy headers and the endpoint returns an empty list
- **THEN** Gateway returns HTTP 200 with `{"models":[]}`

#### Scenario: Reject invalid lookup settings before dispatch

- **WHEN** the request omits a field, conflicts with the provider's auth mode or supplies an endpoint, header or secret override
- **THEN** Gateway returns HTTP 400 with `invalid_request` without sending a lookup

#### Scenario: Reject missing or unrelated records

- **WHEN** the daemon or provider is unknown or the key does not belong to that provider
- **THEN** Gateway returns HTTP 404 with `daemon_not_found`, `provider_not_found` or `provider_key_not_found` respectively without sending credentials

#### Scenario: The host cannot perform the lookup

- **WHEN** the selected daemon is offline or lacks negotiated model listing
- **THEN** Gateway returns HTTP 503 with `daemon_unavailable` or `unsupported_daemon` respectively and sends no credentials
- **AND** Gateway never contacts the provider itself or tries another host

#### Scenario: Report a failed provider request

- **WHEN** the provider rejects authentication with 401 or 403, returns an unusable response or exceeds the deadline
- **THEN** the API distinguishes HTTP 502 `provider_auth_failed`, HTTP 502 `provider_models_unavailable` and HTTP 504 `timeout` respectively without disclosing upstream details
- **AND** clients can still submit a valid model ID through `system/gateway-agent-api` without proving membership in a list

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
