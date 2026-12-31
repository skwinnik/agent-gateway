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
