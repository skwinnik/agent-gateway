# Spec Delta

## ADDED Requirements

### Requirement: Reproducible dashboard navigation previews

The catalog SHALL expose repeatable previews of the shipping dashboard in labelled, collapsed and mobile navigation states. Reviewers SHALL be able to open the Telegram dropdown, follow its directory link and check the breadcrumb return path with isolated data. These states SHALL be available through the regular page stories without a separate prototype implementation.

#### Scenario: Review the collapsed hierarchy

- **WHEN** a reviewer directly opens the collapsed desktop example under Pages
- **THEN** the dashboard starts on the icon rail and the Telegram trigger opens the two destinations described by `domain/dashboard-layout`
- **AND** choosing Users & Groups and returning through the Telegram breadcrumb works inside the preview
- **AND** reopening the original story restores its initial state.

#### Scenario: Review responsive navigation during a connection change

- **WHEN** a reviewer switches a dashboard page to the phone viewport and changes the connection state
- **THEN** the labelled drawer, current breadcrumb and gateway status can be inspected together without a running gateway
- **AND** changing the connection alone preserves the selected page.

#### Scenario: Find the approved design after adoption

- **WHEN** a reviewer opens the catalog after the redesign
- **THEN** Pages shows the compact production views and UI Kit shows their shared controls
- **AND** the catalog contains no standalone Design / Daemons variants or duplicate navigation implementation.
