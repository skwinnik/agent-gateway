# domain/model-providers Specification

## Purpose

Let operators configure OpenAI-compatible endpoints and reuse named credentials across built-in Pi agents on any trusted daemon.

## Requirements

### Requirement: Manage a provider once in Gateway

The dashboard SHALL offer a Providers destination to list, add, edit and remove named providers. Each provider SHALL have a base URL, a choice of Bearer token, API key, custom header or no authentication, and optional additional HTTP headers independent of that choice. Providers MUST be available across all enrolled daemons without host-specific configuration.

#### Scenario: Authorize a reverse proxy separately

- **WHEN** an operator saves a Bearer provider with two additional proxy authentication headers
- **THEN** both header names and the auth mode remain identifiable after reload without displaying saved values
- **AND** Pi agents on two different daemons can select that same provider

#### Scenario: Use a provider behind an authenticating proxy

- **WHEN** an operator chooses no model authentication and supplies a proxy credential header
- **THEN** an agent can use that provider without selecting a model key and keeps the proxy header

### Requirement: Describe providers and keys independently of the runtime

The Providers page and named key controls MUST describe endpoints, authentication, headers and credentials without referring to Pi, built-in runtimes or daemons in interface text. This applies to visible copy and accessible labels. Operator-supplied names and values MUST remain unchanged.

#### Scenario: Configure the first endpoint

- **WHEN** an operator opens the empty Providers page, adds an endpoint and edits it
- **THEN** the empty state offers **Add provider** and the form labels identify the base URL and authentication without a page introduction or runtime instructions

#### Scenario: Manage keys on a configured provider

- **WHEN** an operator inspects the key list, adds or rotates a key or tries to remove an assigned key
- **THEN** the controls, dialogs and conflict message describe the selected provider, key and affected agents without mentioning Pi or daemons
- **AND** the same masking and reassignment rules apply

### Requirement: Manage named credentials independently

Operators SHALL be able to add, rename, rotate and remove multiple named keys per provider. A key MAY serve multiple agents. Replacing its secret MUST keep those assignments. Removing a referenced key or provider MUST require reassignment or deletion of its dependent agents first.

#### Scenario: Rotate one of several keys

- **WHEN** two agents use Work and one uses Personal on the same provider and Work is rotated
- **THEN** the next turn of each Work agent uses the new value and the Personal agent continues using its own key
- **AND** editing another setting never requires reading a saved secret

#### Scenario: Remove an assigned key

- **WHEN** an operator tries to delete a key still selected by an agent
- **THEN** the dashboard explains the conflict and preserves the key and all assignments
- **AND** deletion succeeds after the last dependent agent is reassigned or deleted
