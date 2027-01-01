# Spec Delta

## ADDED Requirements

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

The UI Kit SHALL support tables with compact headers, finely separated rows, aligned action cells and room for wrapping content. Badges, separators, alerts, skeletons and empty states SHALL share the same type scale, spacing and semantic colors. A compact status presentation SHALL pair a marker with text so that meaning survives loss of color.

#### Scenario: Replace loading rows with results

- **WHEN** a compact list finishes loading
- **THEN** the loaded header, cells and status labels align with their loading placeholders
- **AND** rows containing wrapped content grow enough to keep labels and actions accessible.

#### Scenario: Display a problem or an empty result

- **WHEN** an alert or empty state appears in a constrained work area
- **THEN** its message wraps and any recovery action remains visible or reachable by scrolling within that area.

### Requirement: Consistent compact overlays

Menus, select popups, tooltips, dialogs and sheets SHALL use the same compact typography, borders and interaction states as inline controls, including when shown outside the containing page. Their contents SHALL fit or scroll within the available viewport.

#### Scenario: Use a menu next to a viewport edge

- **WHEN** a trigger near an edge opens a menu or choice list
- **THEN** its options and focused item remain visible or scroll into view with consistent selection and disabled styling.

#### Scenario: Complete a long dialog on a small screen

- **WHEN** a dialog or sheet contains more fields than fit on screen
- **THEN** the operator can reach its title, fields, validation messages, dismissal and completion actions without losing content beyond the viewport.
