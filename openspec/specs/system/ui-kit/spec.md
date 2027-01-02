# system/ui-kit Specification

## Purpose

Give application developers a single source of reusable controls and styles. Detect departures from the shared UI contract before they reach a dashboard user.

## Requirements

### Requirement: Share reusable components through one workspace API

Applications SHALL consume reusable controls from the public component entry point of `@agent-gateway/ui-kit`. The private kit MUST be usable without importing an application, its data client, routing or domain models. Applications own feature composition and the meaning of values and actions.

#### Scenario: Reuse the same control in different features

- **WHEN** a developer builds the agent picker for a new Web chat and the default agent picker for a Telegram bot
- **THEN** both features use the same public selection control
- **AND** each feature supplies its available options, identifying details and selection handler

#### Scenario: Compose domain behavior

- **WHEN** a Telegram settings field presents an inherited choice alongside explicit values
- **THEN** the application can compose a named feature field around the shared control
- **AND** the application translates the choice into an absent override without introducing Telegram concepts into the kit

### Requirement: Deliver a shared theme with each consumer

The kit SHALL supply shared colors, typography, radii, component variants and interaction styles through a public theme entry point. Applications MUST retain control over page layout and responsive composition. The installed gateway MUST include the styles and browser assets needed for all migrated controls without a separate UI Kit installation.

#### Scenario: Render a production build away from the workspace

- **WHEN** an operator opens a packaged gateway and navigates to a lazily loaded dashboard view
- **THEN** shared controls and their popups have the same theme, focus indications and disabled states as in development
- **AND** assets resolve using the gateway's existing management listener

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

### Requirement: Reject controls that bypass the kit

Application lint checks SHALL reject native buttons, inputs, text areas, selects, dialogs and table elements covered by the kit. They MUST reject direct use of the underlying primitive libraries, former application UI paths and private kit paths. The implementation of the kit MUST be able to use its underlying elements and primitives.

#### Scenario: Reintroduce a native dropdown

- **WHEN** a dashboard view renders a native `select` or a styled native `button`
- **THEN** verification fails for the offending element and identifies the corresponding UI Kit control

#### Scenario: Import an implementation directly

- **WHEN** an application imports or re-exports a primitive from a restricted library, the retired UI directory or a private package source file
- **THEN** verification fails even when the import uses an alias or the module is a non-JSX helper

#### Scenario: Compose a page with ordinary markup

- **WHEN** a view uses headings, links, labels, form structure and layout utilities around shared controls
- **THEN** the UI Kit checks accept that composition

### Requirement: Verify the origin of reserved components

Every public UI Kit component name SHALL be reserved in application UI code. Uses MUST resolve to the corresponding public export, except for the chat composer's specialized input in its feature integration. Verification MUST account for imported names, local aliases, namespace access and local component declarations, while allowing distinct feature components to compose kit controls.

#### Scenario: Alias a legitimate import

- **WHEN** a view imports the public `Select` as `AgentPicker` or uses `Kit.Select` from the public package namespace
- **THEN** the origin check accepts both forms

#### Scenario: Disguise a replacement

- **WHEN** a view imports a foreign `Select` under an alias, imports a foreign component as `Select`, uses `Other.Select` or declares a local `Select` component
- **THEN** the origin check rejects the substitute
- **AND** a local re-export cannot serve as the public package entry point

#### Scenario: Distinguish unrelated symbols

- **WHEN** code uses a type-only name or an unrelated data property with the same spelling as a public component
- **THEN** the component origin check does not report it as a rendered control

#### Scenario: Preserve the specialized chat input

- **WHEN** the chat composer uses the input supplied by its message editing integration
- **THEN** the origin check accepts that input in the composer
- **AND** the same member name from another source or used outside that integration receives no exemption

### Requirement: Enforce the contract during development and review

The workspace SHALL apply the same UI Kit violations as errors in `pnpm check` and in pull request verification. Each diagnostic MUST identify the offending source location and direct the contributor to the public API or the kit extension path.

#### Scenario: Catch a regression before merging

- **WHEN** a contributor adds a prohibited control to a new dashboard view
- **THEN** local verification exits unsuccessfully and CI fails the corresponding check
- **AND** replacing the violation with the appropriate public component clears that diagnostic

### Requirement: Consistent compact control sizes and states

The UI Kit SHALL provide a coherent compact scale for buttons, icon actions, text fields, text areas, search, selects, checkboxes, radios and segmented controls. Controls used together SHALL align by size and text baseline. Applicable hover, focus, selected, disabled, busy and invalid states SHALL remain distinguishable at compact sizes.

#### Scenario: Combine toolbar controls

- **WHEN** search, a select and primary and secondary actions share a standard toolbar
- **THEN** single-line controls align at the same height with consistent text, icon spacing and corner treatment
- **AND** keyboard focus remains visible along the edges of every control.

#### Scenario: Select a list filter

- **WHEN** an operator selects a filter in the underlined segmented presentation
- **THEN** an underline and emphasized label identify the current choice
- **AND** changing the choice by keyboard communicates the same selection as changing it by pointer.

#### Scenario: Review a compact form

- **WHEN** a form presents single-line, multiline and choice controls with validation feedback and disabled options
- **THEN** labels, entered text, selection, disabled states and associated errors remain readable without clipping at narrow widths.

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

### Requirement: Consistent compact overlays

Menus, select popups, tooltips, dialogs and sheets SHALL use the same compact typography, borders and interaction states as inline controls, including when shown outside the containing page. Their contents SHALL fit or scroll within the available viewport.

#### Scenario: Use a menu next to a viewport edge

- **WHEN** a trigger near an edge opens a menu or choice list
- **THEN** its options and focused item remain visible or scroll into view with consistent selection and disabled styling.

#### Scenario: Complete a long dialog on a small screen

- **WHEN** a dialog or sheet contains more fields than fit on screen
- **THEN** the operator can reach its title, fields, validation messages, dismissal and completion actions without losing content beyond the viewport.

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
