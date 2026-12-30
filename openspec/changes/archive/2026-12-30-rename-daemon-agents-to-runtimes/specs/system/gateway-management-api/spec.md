# Spec Delta

## MODIFIED Requirements

### Requirement: Publish the management contract

The management listener SHALL serve a machine-readable OpenAPI document at `/api/v1/openapi.json` and an interactive reference at `/docs`. The contract MUST describe the published operations, accepted inputs, success and error responses and event formats. Incompatible changes to v1 MUST use a new API version. The sole exception is the one-time replacement of the seven canary-only daemon agent operations with `system/runtime-management-api` before their first stable release.

#### Scenario: Discover operations on an installed gateway

- **WHEN** a client fetches the OpenAPI document from a running gateway
- **THEN** it describes daemon creation, listing, lookup, deletion and event streaming under `/api/v1`
- **AND** an operator can use the interactive reference to inspect these operations and execute a list request against that gateway

#### Scenario: Publish the runtime names before the first stable management release

- **WHEN** a client reads the v1 OpenAPI document after this replacement
- **THEN** the seven runtime operations use the new paths, operation names, parameters, payloads and errors without aliases for `/agents`, `/agent-candidates` or `/agent-registry` under a daemon
- **AND** daemon lifecycle operations and events retain their existing paths and schemas

#### Scenario: A later incompatible operation changes

- **WHEN** a later change would break a v1 client, including one using the runtime operations
- **THEN** that change requires a new API version
