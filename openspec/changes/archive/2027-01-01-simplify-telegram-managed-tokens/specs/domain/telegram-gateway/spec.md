# Spec Delta

## MODIFIED Requirements

### Requirement: Inspect bots by manager

The **Gateways > Telegram** table SHALL show each registered bot once, with **Bot**, **Status**, **Polling**, **Management** and **Agents** columns. Standalone bots and managers with no parent belong at the top level. Each managed bot MUST appear under its immediate manager, including when it manages other bots. Branches SHALL start expanded and support keyboard operation at any depth. The **Status** column MUST carry any collapsed branch attention count.

#### Scenario: Trace a nested manager

- **WHEN** Studio manages Team, Team manages Ops and Support has no manager
- **THEN** Studio and Support are the roots, Team appears under Studio and Ops appears under Team
- **AND** each row shows the verified username linked to the account and its connected agent names or an empty state
- **AND** usernames have no decorative Telegram icon and the hierarchy retains its disclosure arrows and indentation
- **AND** expanding or collapsing a branch leaves the operator on the list and preserves the other branches across refreshes

#### Scenario: Find issues inside a collapsed branch

- **WHEN** a collapsed branch contains one bot with a polling failure and a connection review, plus one registration request awaiting review
- **THEN** its manager shows **2 need attention** in **Status** beside its own status, counting distinct hidden rows including those under nested managers
- **AND** the count updates on refresh without changing the manager's own status or expanding the branch
- **AND** expanding the branch removes that summary from the manager and the **Bot** cell never contains it

#### Scenario: Disable and then remove a manager

- **WHEN** Studio manages Team, Team manages Ops and the operator disables management on Studio
- **THEN** Studio shows management as **Off** and Team and Ops retain their positions and independent polling states
- **AND** after Studio is removed, Team becomes a root and Ops remains under Team

### Requirement: Explain each bot's status in the list

Each bot row SHALL show text badges for its own operating status and separate review states. The corresponding badge tooltips MUST contain diagnostic explanations and next steps in place of inline descriptions. Ordinary polling and readiness to manage other bots MUST remain separately visible. An unavailable manager MUST NOT make a working child appear offline. **Ready** for ordinary polling MUST NOT imply that an agent, audience or delivery check passed.

#### Scenario: Distinguish polling from management

- **WHEN** an idle manager is ready to register bots and its child is polling normally
- **THEN** the manager shows **Idle** for ordinary work and **Ready** for management, and the child shows **Ready** with **Polling**
- **AND** if management fails, the **Management** cell shows **Error** and its tooltip gives the reason while the child retains its own status

#### Scenario: Identify a bot that needs intervention

- **WHEN** polling fails, including when a rejected credential cannot be synchronized
- **THEN** the affected row shows **Not ready** and its tooltip explains the problem without directing the operator to **Recover token**
- **AND** a reported user change still shows **Review connections** on the registered bot
- **AND** the row continues to show the actual polling state, including **Idle** for paused connections and **Connecting** during startup

#### Scenario: Inspect overlapping diagnostics

- **WHEN** a managed bot has a polling diagnostic and requires connection review
- **THEN** the **Not ready** tooltip explains the diagnostic while **Review connections** remains visible
- **AND** hover, keyboard focus or a tap on a diagnostic badge reveals the associated details without navigating or changing any bot
- **AND** closing the tooltip leaves the status, polling state and branch unchanged
- **AND** the row contributes once to hidden attention counts and successful synchronization cannot dismiss a connection review
- **AND** no **Token recovery** badge, hint or count remains and an unconfirmed rotation alone does not make a working bot appear offline

### Requirement: Maintain managed credentials independently

The dashboard SHALL select credential actions by the bot's immediate manager relationship. Only **Rotate token** is offered for a linked bot. It MUST require explicit confirmation of revocation, with no disclosure of credentials. For accounts without a parent, the manual replacement button beside **Bot token** MUST read **Change**. The dashboard MUST explain the effects of disabling a manager or removing an account.

#### Scenario: Choose the action at any depth

- **WHEN** Studio manages Team and Team manages Ops
- **THEN** Studio's **Configure** tab offers only **Change** under **Bot token** and selecting it opens the **Change token** dialog
- **AND** Team and Ops offer only **Rotate token** on **Configure** and on the corresponding agent **Integrations** cards
- **AND** neither linked account offers manual entry, **Recover token**, a recovery dialog or a link to manual replacement

#### Scenario: Wait for an authoritative relationship

- **WHEN** the management summary is loading, missing, stale or failed
- **THEN** the operator cannot submit a credential change based on an assumed root or a stale dialog
- **AND** a failed read offers a retry and leaves existing connections and token registration available

#### Scenario: Confirm revocation

- **WHEN** an operator selects **Rotate token** for a linked bot with a ready manager
- **THEN** the confirmation identifies that bot and warns that other clients using the current token will lose access immediately
- **AND** cancelling leaves the token untouched and repeated clicks while pending submit only once
- **AND** the dashboard reports success only for a confirmed rotation under `system/telegram-management-api`

#### Scenario: Recover after a lost response

- **WHEN** Telegram may have revoked the old token and the gateway or dashboard cannot confirm the result
- **THEN** the initiating view reports an unconfirmed outcome and can explicitly confirm another rotation after refreshing current state
- **AND** the warning explains that another rotation revokes the then-current token
- **AND** automatic synchronization under `system/telegram-delivery` preserves connections, assignments and eligible history and never reports rotation success

#### Scenario: Lose access to the manager

- **WHEN** the immediate manager is off, connecting or unavailable while the link remains
- **THEN** **Rotate token** is disabled on both surfaces with guidance to restore the manager
- **AND** a working child can keep using its own token and no manual fallback appears

#### Scenario: Stop using a manager

- **WHEN** the operator disables management or removes the manager from the gateway
- **THEN** the operator sees the affected managed bots before confirmation and loses the corresponding manager actions
- **AND** the other accounts retain their own credentials, connections and history, and can continue using valid tokens
- **AND** removing a managed account removes its local credentials and connections without deleting the Telegram bot or affecting siblings
- **AND** disabling preserves the links while removing the manager makes **Change** available to its direct children once their unlinked state is known
