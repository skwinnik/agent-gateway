# Spec Delta

## ADDED Requirements

### Requirement: Controlled switches

The UI Kit SHALL provide an accessible compact switch with a stable name, an externally supplied checked state, visible focus and a disabled state. It MUST let the caller request confirmation before committing a change. The visible and accessible values MUST track the supplied state.

#### Scenario: Review a requested change

- **WHEN** a caller supplies an unchecked switch and the operator clicks it or presses Space while it has focus
- **THEN** the caller receives one request to turn it on and the switch stays unchecked until the caller supplies the new value
- **AND** cancellation leaves it unchecked and accepting the change updates both the visible and announced state

#### Scenario: Block repeat requests

- **WHEN** a switch is disabled while a change is pending
- **THEN** neither pointer nor keyboard interaction requests a further change and the current value remains identifiable

### Requirement: Rows with a primary destination and independent actions

The UI Kit SHALL support rows with one designated primary link or button. Passive areas MUST invoke that control exactly once on an ordinary click or tap. The row MUST retain table semantics and the primary control MUST remain keyboard accessible without a duplicate row focus stop.

#### Scenario: Follow the primary destination

- **WHEN** the operator selects passive cell content, an icon in the primary control or row whitespace
- **THEN** the primary action runs once and keyboard activation of the control has the same outcome
- **AND** ordinary rows without a designated action retain their existing behavior

#### Scenario: Interact independently

- **WHEN** the operator uses another link, button, disabled control, child icon of an independent action or a dialog opened from the row
- **THEN** row navigation stays inactive
- **AND** selecting text or using a modified click on a link does not cause additional navigation

### Requirement: Tooltips on passive and actionable content

The UI Kit SHALL support a tooltip on an existing action button without nesting buttons or adding another focus stop. Inspection MUST expose the description without activating the action. Passive badge hints MUST remain accessible by hover, focus and tap.

#### Scenario: Inspect and activate separately

- **WHEN** an operator hovers over or focuses a button with a hint
- **THEN** the tooltip opens, the trigger remains a single named button and its accessible description includes the hint
- **AND** Escape or leaving the trigger dismisses the hint without performing the action
- **AND** clicking or activating the button with the keyboard invokes its action exactly once

#### Scenario: Inspect on a touch screen

- **WHEN** the operator uses the touch inspection gesture on an action button and releases it
- **THEN** the explanation is available and no action fires on release
- **AND** a separate ordinary tap on the button invokes its action once
- **AND** tapping a passive badge still opens its explanation without invoking an action
