# Spec Delta

## MODIFIED Requirements

### Requirement: Monitor all daemon connections in the dashboard

The dashboard SHALL list each known daemon's name and availability, plus the OS and software version of a live registration when available. It MUST support search by stable ID without displaying the ID in the table or selection lists. It MUST reflect changes without a manual refresh and distinguish loss of dashboard updates from loss of a daemon connection. Selecting the name or any passive part of a row MUST open the daemon detail page for that ID.

#### Scenario: Start with no records

- **WHEN** the dashboard loads an empty list
- **THEN** the operator sees an invitation to add the first daemon

#### Scenario: Follow multiple hosts

- **WHEN** a CLI-created daemon and a dashboard-created daemon have the same name and only one registers
- **THEN** searching by either ID finds the corresponding row and only the registered daemon appears online
- **AND** when that host disconnects and reconnects, its row follows the new state and registration details while the other stays pending

#### Scenario: Live updates stop

- **WHEN** the browser loses the update stream
- **THEN** the dashboard indicates that its data may be stale without declaring the daemons offline
- **AND** after reconnecting it replaces stale data with the current records and clears the warning

#### Scenario: Open a specific daemon from the list

- **WHEN** an operator views two hosts with the same name on desktop or mobile
- **THEN** each row shows the name without a computer icon or a separate **Runtimes** action
- **AND** clicking a passive cell or activating the name by keyboard opens that daemon's details with its name, availability and the runtime area defined in `domain/runtime-onboarding`
- **AND** the Daemons breadcrumb returns to the list

#### Scenario: Inspect a host while updates are interrupted

- **WHEN** the operator opens a row from the last known snapshot while the gateway reconnects
- **THEN** the selected host stays identifiable and remote runtime actions are unavailable until a live, capable host is available
- **AND** reconnecting never runs a check or change on the operator's behalf

#### Scenario: Delete from a navigable row

- **WHEN** the operator chooses the delete icon and cancels the confirmation
- **THEN** the dialog targets that daemon alone and the list stays open throughout without opening daemon details
