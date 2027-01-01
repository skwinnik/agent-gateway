# Spec Delta

## ADDED Requirements

### Requirement: Use Pi immediately on a new daemon

The daemon CLI and dashboard SHALL list Pi as built-in on capable installations without Add runtime, Registry access or manual configuration. Both MUST offer Check and include Pi in Check all. They MUST omit edit, replacement and removal actions for Pi and retain them for editable entries.

#### Scenario: Connect a clean host

- **WHEN** an operator lists runtimes before enrollment and then connects that host to a compatible Gateway
- **THEN** both lists identify the same Pi runtime even with no configured external programs
- **AND** Pi is available in Add agent without launching it during listing

#### Scenario: Distinguish built-in and custom Pi

- **WHEN** the account also has a custom runtime named `pi`
- **THEN** the operator sees two distinguishable entries and can still replace or remove the custom one independently

### Requirement: Inspect instruction support

Runtime checks SHALL distinguish support for both instruction modes, Append alone and no system prompt capability. The displayed support MUST be unknown when a matching check is missing, failed or stale. Checking MUST remain independent of model access.

#### Scenario: Inspect a limited program

- **WHEN** a program successfully initializes but reports no system prompt capability
- **THEN** the check still succeeds and the operator can distinguish context delivery from unverified capability information
