# Spec Delta

## MODIFIED Requirements

### Requirement: Dense data display and feedback

The UI Kit SHALL support tables with compact headers, finely separated rows, aligned action cells and room for wrapping content. Badges, separators, alerts, skeletons and empty states SHALL share the same type scale, spacing and semantic colors. Standalone statuses SHALL frame the marker and text together. Inline statuses SHALL omit the border and padding for alignment with table headings or use inside outlined controls. Its meaning MUST survive loss of color.

#### Scenario: Replace loading rows with results

- **WHEN** a compact list finishes loading
- **THEN** the loaded header, cells and status labels align with their loading placeholders
- **AND** rows containing wrapped content grow enough to keep labels and actions accessible.

#### Scenario: Display a problem or an empty result

- **WHEN** an alert or empty state appears in a constrained work area
- **THEN** its message wraps and any recovery action remains visible or reachable by scrolling within that area.

#### Scenario: Compose a compact status with an existing control

- **WHEN** a developer presents a compact status on its own, in a tooltip trigger or inside an outlined action
- **THEN** the marker and label share a single visible frame with no second border inside the action
- **AND** the badge introduces no extra control or focus stop and leaves focus and disabled states distinguishable

#### Scenario: Align a status with the column heading

- **WHEN** a table shows a compact status under a visible heading
- **THEN** the marker and text appear inline with no frame or extra horizontal padding
- **AND** the same status can regain its outline when the table collapses into cards

### Requirement: Preserve accessible control interactions

The migrated controls SHALL preserve accessible names, keyboard and pointer operation, focus behavior, disabled states and the values delivered to application handlers. Selection controls MUST distinguish option identity from display text and support long labels and scrolling in narrow views.

#### Scenario: Select from inside a dialog

- **WHEN** an operator opens a long list inside a dialog and selects one of two identically named entries by its identifying details
- **THEN** the list stays within the viewport, the selected ID reaches the feature and focus returns to the trigger
- **AND** pressing Escape in a reopened list closes that list without dismissing the dialog or changing the value

#### Scenario: Preserve disabled input and form behavior

- **WHEN** an operator interacts with a disabled choice or opens a picker inside a form
- **THEN** disabled choices cannot trigger changes and opening the picker cannot submit the form

#### Scenario: Select a value with identifying details

- **WHEN** an option includes a primary label and identifying detail
- **THEN** the list presents the detail separately from the label and permits it to wrap
- **AND** any generated selection title keeps the values distinct without a middle dot or another punctuation chain
- **AND** the field's accessible name and the chosen value are independent of that formatting
