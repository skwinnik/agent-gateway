# Spec Delta

## MODIFIED Requirements

### Requirement: Publish the management contract

The management listener SHALL serve a machine-readable OpenAPI document at `/api/v1/openapi.json` and an interactive reference at `/docs`. Describe published operations, accepted inputs, success and error responses and event formats. Incompatible changes to v1 MUST use a new API version except for the one-time replacements of the seven daemon agent operations and the Telegram management contract before their first stable releases.

#### Scenario: Discover operations on an installed gateway

- **WHEN** a client fetches the OpenAPI document from a running gateway
- **THEN** it describes daemon creation, listing, lookup, deletion and event streaming under `/api/v1`
- **AND** an operator can use the interactive reference to inspect these operations and execute a list request against that gateway

#### Scenario: Publish the runtime names before the first stable management release

- **WHEN** a client reads the v1 OpenAPI document after this replacement
- **THEN** the seven runtime operations in `system/runtime-management-api` use the new paths, operation names, parameters, payloads and errors without aliases for `/agents`, `/agent-candidates` or `/agent-registry` under a daemon
- **AND** daemon lifecycle operations and events retain their existing paths and schemas

#### Scenario: Replace pre-release Telegram bot settings

- **WHEN** the dashboard and external clients adopt `system/telegram-management-api` in v1
- **THEN** the reference publishes bot accounts, shared checks and assignment summaries under `/api/v1/gateways/telegram/bots` and connection operations, moves, checks and discovery under `/api/v1/agents/{agentId}/telegram/connections`
- **AND** the reference publishes shared directory reads and discovery under `/api/v1/gateways/telegram/directory` without requiring an agent or changing the connection contract
- **AND** the former bot-scoped connection and discovery routes are absent from OpenAPI and return 404 without redirects, aliases or writes
- **AND** the agent records in `system/gateway-agent-api`, conversation audit, other conversation operations and all non-Telegram APIs keep their contracts

#### Scenario: A later incompatible operation changes

- **WHEN** a later change would break a v1 client, including one using the runtime or Telegram operations
- **THEN** that change requires a new API version
