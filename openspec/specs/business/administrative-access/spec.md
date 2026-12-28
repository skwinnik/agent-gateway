# business/administrative-access Specification

## Purpose

Let the single administrator inspect limited gateway status while withholding administrative information from everyone else. Technical enforcement is specified separately in `technical/administrative-access`.

## Requirements

### Requirement: Single administrator inspection

The designated administrator SHALL be able to inspect the running gateway revision and whether it uses configured storage. That status SHALL remain read-only. When registry enrollment is configured, the same protected view SHALL offer registry management under `business/agent-registry`. With configured writable channel storage, it SHALL also offer only channel and destination controls in `business/channel-registration` and `business/destination-access`.

#### Scenario: Administrator opens the status view

- **WHEN** the designated administrator opens the enabled administrative view with valid access
- **THEN** the view shows the running revision and storage mode without changing gateway state

#### Scenario: Administrator manages enrollment

- **WHEN** the designated administrator opens the view with registry enrollment configured
- **THEN** the view offers enrollment defaults, link management and registered-agent controls and, when configured, channel and destination controls without offering unrelated gateway management

#### Scenario: Administrator manages channels

- **WHEN** the designated administrator opens the protected view with configured writable channel storage
- **THEN** it offers channel registration, credential rotation and per-chat allowlist replacement while withholding previously issued credentials

### Requirement: Restricted administrative information

People without valid administrator access SHALL receive no administrative view or status information. Prior successful access SHALL NOT grant continued access after it ceases to be valid.

#### Scenario: Another person attempts access

- **WHEN** someone other than the designated administrator tries to inspect administrative status
- **THEN** no administrative information is disclosed

#### Scenario: Access is no longer valid

- **WHEN** a previously authorized administrator refreshes after their access expires
- **THEN** the view withholds status and reports that it is unavailable without retaining the previous values

### Requirement: Honest unavailable and local experiences

The administrative view SHALL display unavailable status without stale values when it cannot retrieve current information. A person using the standalone local entry page SHALL need no credentials and SHALL receive no administrative functionality.

#### Scenario: Status cannot be retrieved

- **WHEN** the administrator requests updated status and it is unavailable
- **THEN** the view removes old values and shows a neutral unavailable message

#### Scenario: Developer opens the standalone entry

- **WHEN** a developer opens the standalone local page with other applications stopped
- **THEN** its existing desktop and mobile presentation explains its scaffold status without asking for credentials or displaying gateway status
