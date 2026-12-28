# Spec Delta

## MODIFIED Requirements

### Requirement: Single administrator inspection

The designated administrator SHALL be able to inspect the running gateway revision and whether it uses configured storage. That status SHALL remain read-only. When registry enrollment is configured, the same protected view SHALL offer only the registry management actions specified in `business/agent-registry`.

#### Scenario: Administrator opens the status view

- **WHEN** the designated administrator opens the enabled administrative view with valid access
- **THEN** the view shows the running revision and storage mode without changing gateway state

#### Scenario: Administrator manages enrollment

- **WHEN** the designated administrator opens the view with registry enrollment configured
- **THEN** the view offers enrollment defaults, link management and registered-agent controls without offering unrelated gateway management
