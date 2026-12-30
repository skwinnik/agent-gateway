# Spec Delta

## ADDED Requirements

### Requirement: Reconcile agent bindings against confirmed runtime state

The gateway SHALL apply the loss rules in `domain/gateway-agents` for exactly the affected daemon and runtime IDs before returning success for a confirmed removal or a current complete runtime list showing their absence. A failed, incomplete or stale read, a failed check or an uncertain removal MUST NOT establish absence. Reconciliation MUST preserve the runtime response schemas.

#### Scenario: Remove a runtime through the gateway

- **WHEN** a daemon confirms `DELETE /runtimes/{runtimeId}` for the reviewed revision
- **THEN** before the HTTP 200 response, every dependent agent becomes unavailable and its previous chats become read-only
- **AND** other runtimes on that daemon and matching IDs on other daemons are unaffected

#### Scenario: Observe removal through the daemon CLI

- **WHEN** an operator removes a runtime locally and the next successful `runtimes.list` for that daemon omits its ID
- **THEN** the gateway records the loss even if the request came from an external API client
- **AND** subsequent lists, including one showing the ID again, cannot reopen old chats

#### Scenario: Recreate an ID between observations

- **WHEN** a local removal and recreation happen between successful lists and the gateway has never observed the ID missing
- **THEN** the gateway preserves the binding and chat access even if the configuration revision changed

#### Scenario: Lose a removal reply

- **WHEN** the connection drops before a remote removal is confirmed
- **THEN** the gateway retains the prior binding and reports the existing uncertain outcome without replaying the request
- **AND** a later valid list can establish absence

#### Scenario: Ignore a superseded result

- **WHEN** an older list finishes after a later validated binding to a newly added runtime
- **THEN** the older omission cannot make the new binding unavailable
