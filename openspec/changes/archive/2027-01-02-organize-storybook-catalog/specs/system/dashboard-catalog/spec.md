# Spec Delta

## ADDED Requirements

### Requirement: Browse stories by the visible dashboard screen

**Pages** SHALL follow dashboard navigation order. Each distinct scenario MUST have one home under the area and screen, tab or dialog visible when it opens. Shared navigation examples SHALL appear directly under **Pages / Navigation** and shared controls under **UI Kit**. Within a screen, the usual state MUST precede variations, then loading states and finally failures.

#### Scenario: Browse dashboard areas

- **WHEN** a reviewer browses **Pages**
- **THEN** the dashboard areas appear in order as Daemons, Providers, Agents, Chats, Telegram and MCP, followed by Navigation
- **AND** Runtimes appears under Daemons, Keys under Providers and Users & Groups under Telegram
- **AND** the shared sidebar and mobile drawer examples are accessible under Navigation

#### Scenario: Find a state involving more than one feature

- **WHEN** a reviewer looks for Telegram connection settings or a group move review for an agent
- **THEN** each example appears once under **Agents / Gateways**
- **AND** MCP tool access appears under **Agents / Integrations**, server configuration under **MCP / Configure** and a pending tool review in a chat under **Chats**

#### Scenario: Compare a list with its loading and failure states

- **WHEN** a reviewer expands **Daemons / List**
- **THEN** the populated list appears first, followed by variations such as the empty list, then loading and failures
- **AND** an initial failure remains distinguishable from a connection interruption after records have loaded

### Requirement: Find and reopen a named page state

Reviewers SHALL be able to find a page state by browsing the sidebar or searching for the screen name. Each screen MUST use a recognizable dashboard label and each story MUST name its state in sentence case, preserving acronyms and proper names. Every distinct state MUST have a direct URL that reproduces the advertised view on reload under the selected global settings.

#### Scenario: Find a failed model lookup

- **WHEN** a reviewer searches for **Add agent** or browses **Pages / Agents / Add agent**
- **THEN** **Model list failed** is available alongside **Built-in**, **External** and **Manual model ID**
- **AND** opening its link with the backend connected shows the Add agent dialog with a failed model lookup and a way to retry
- **AND** after a successful retry, reloading the story reproduces the failure

#### Scenario: Find a conversation awaiting permission

- **WHEN** a reviewer searches for **Conversation** or browses **Pages / Chats / Conversation**
- **THEN** **Permission requested** is available alongside **History**, **Streaming reply** and **Failed turn**
- **AND** opening or reloading its link with the backend connected shows the selected chat, its history and the outstanding permission prompt

#### Scenario: Find a pending bot registration

- **WHEN** a reviewer searches for **Bot registration** or browses **Pages / Telegram / Bot registration**
- **THEN** opening or reloading **Pending** with the backend connected shows the request waiting for Telegram in the bot list
- **AND** the ready-for-review row, the open registration review and the expired request remain separately selectable and linkable
