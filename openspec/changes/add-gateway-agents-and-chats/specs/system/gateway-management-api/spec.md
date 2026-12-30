# Spec Delta

## MODIFIED Requirements

### Requirement: Delete a daemon by ID

`DELETE /api/v1/daemons/{daemonId}` SHALL perform the deletion defined in `domain/daemon-onboarding` using only the path ID. Removal of the record, invalidation of its key and outstanding setup token, and the binding loss effects in `domain/gateway-agents` MUST commit atomically. The gateway MUST close all authenticated connections for that ID before returning HTTP 204 with no response body.

#### Scenario: Delete a pending or offline daemon

- **WHEN** a client deletes an existing record with no active registration
- **THEN** the gateway returns HTTP 204, omits the ID from the collection and returns HTTP 404 with `daemon_not_found` on subsequent lookup
- **AND** any previously issued setup token and daemon key remain unusable across gateway restarts

#### Scenario: Delete a daemon during registration

- **WHEN** a client deletes an online daemon with an outstanding replacement token and a second connection authenticated under the same ID
- **THEN** the gateway closes both the registered connection and the connection awaiting registration
- **AND** the old key cannot authenticate, the replacement token cannot enroll a host and a late registration cannot restore the record

#### Scenario: Deletion cannot be committed

- **WHEN** a storage error prevents deletion
- **THEN** the gateway returns HTTP 500 with `internal_error` and leaves the record, credentials, connections, agents and chat permissions unchanged
- **AND** subscribers receive no deletion update

#### Scenario: Retire a host with dependent agents

- **WHEN** a client deletes one of two daemons that have the same display name and local runtime IDs
- **THEN** before the HTTP 204 response, all remaining agents bound to that daemon ID become unavailable and their conversations become permanently read-only
- **AND** the other daemon's agents and chats retain their state and no historical snapshot is removed
