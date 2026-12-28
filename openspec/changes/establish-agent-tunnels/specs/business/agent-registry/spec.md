# Spec Delta

## MODIFIED Requirements

### Requirement: Administrative disable control

The administrator SHALL be able to disable or re-enable a registered agent. A disabled agent SHALL remain listed, lose its current gateway connection and be ineligible for future agent access until re-enabled. Disabling SHALL leave locally owned work and saved relationships intact.

#### Scenario: Disable and re-enable

- **WHEN** the administrator disables an agent and later re-enables it
- **THEN** the registry shows the current state and the agent's eligibility changes without a new enrollment
- **AND** disable ends current connectivity without cancelling local work; re-enable permits a new connection without reviving the old one

#### Scenario: Disable result is not received

- **WHEN** disabling succeeds but the administrator does not receive its confirmation
- **THEN** the agent still loses gateway connectivity and remains disabled
