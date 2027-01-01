# Spec Delta

## MODIFIED Requirements

### Requirement: Manage independent Telegram bots

**Gateways > Telegram** SHALL list bots by verified identity and polling status in a tree table. **Add bot** MUST require only a token. A new bot starts idle with no connections or grants. Account controls MUST be limited to credentials, shared checks, removal and the managed bot operations below. The page MUST link to connected agents and offer no bot-wide activation switch, agent picker or connection editor.

#### Scenario: Connect two bots

- **WHEN** an operator supplies a valid token for each of two bots before creating any agents
- **THEN** each shows its verified identity and a link to Agents for setup without requiring a default agent
- **AND** both bots stay idle and accept no agent requests
- **AND** changing one bot leaves the other bot and its conversations unchanged

#### Scenario: Follow a connection from a shared bot

- **WHEN** an operator opens a bot serving Developer and DevOps
- **THEN** the bot page lists both agents by name, distinguishes duplicate names and links to their respective connections without displaying IDs
- **AND** choosing DevOps opens that bot on the DevOps **Integrations** tab without changing either connection
- **AND** the bot page offers no controls for connecting, editing, toggling or disconnecting individual agents

#### Scenario: Warn about delivery limitations

- **WHEN** an operator configures a group or expects private topics on an agent's Telegram connection
- **THEN** settings show the bot's private topic support and warn when Telegram privacy or membership may prevent delivery of the requested messages
- **AND** an operator can see when Steer falls back to Queue

## ADDED Requirements

### Requirement: Inspect bots by manager

The **Gateways > Telegram** table SHALL show each registered bot once, with **Bot**, **Status**, **Polling**, **Management** and **Agents** columns. Standalone bots and managers with no parent belong at the top level. Each managed bot MUST appear under its immediate manager, including when it manages other bots. Branches SHALL start expanded and support keyboard operation at any depth.

#### Scenario: Trace a nested manager

- **WHEN** Studio manages Team, Team manages Ops and Support has no manager
- **THEN** Studio and Support are the roots, Team appears under Studio and Ops appears under Team
- **AND** each row shows the verified username linked to the account and its connected agent names or an empty state
- **AND** expanding or collapsing a branch leaves the operator on the list and preserves the other branches across refreshes

#### Scenario: Find issues inside a collapsed branch

- **WHEN** a collapsed branch contains a bot needing both connection review and token recovery and a request awaiting review
- **THEN** its manager shows two hidden rows needing attention, including those under nested managers
- **AND** the count updates on refresh without changing the manager's own status or expanding the branch

#### Scenario: Disable and then remove a manager

- **WHEN** Studio manages Team, Team manages Ops and the operator disables management on Studio
- **THEN** Studio shows management as **Off** and Team and Ops retain their positions and independent polling states
- **AND** after Studio is removed, Team becomes a root and Ops remains under Team

### Requirement: Explain each bot's status in the list

Each bot row SHALL show its own operating status and any action needed in text. Ordinary polling and readiness to manage other bots MUST remain separately visible. An unavailable manager MUST NOT make a working child appear offline. **Ready** for ordinary polling MUST NOT imply that an agent, audience or delivery check passed.

#### Scenario: Distinguish polling from management

- **WHEN** an idle manager is ready to register bots and its child is polling normally
- **THEN** the manager shows **Idle** for ordinary work and **Ready** for management, and the child shows **Ready** with **Polling**
- **AND** if management fails, the manager shows the error and reason while the child retains its own status

#### Scenario: Identify a bot that needs intervention

- **WHEN** polling fails or a token needs recovery
- **THEN** the affected row shows **Not ready** and the reason, including **Token recovery** when required
- **AND** a reported user change shows **Review connections** on the registered bot even if token recovery is also required
- **AND** the row continues to show the actual polling state, including **Idle** for paused connections and **Connecting** during startup

### Requirement: Follow registration in the manager's branch

The table SHALL show each live registration request as a distinct **Request** row under its manager with the requested username and current stage. Opening the row MUST resume that specific request. Only registered accounts SHALL have bot details, polling, management and agent information.

#### Scenario: Review the correct request

- **WHEN** two requests under the same manager are waiting for Telegram and one receives a match
- **THEN** that row changes from **Waiting for Telegram** to **Review registration** while the other stays waiting
- **AND** opening the matched row shows the observed bot and creator for explicit review without registering either request

#### Scenario: Reconcile the list after reconnecting

- **WHEN** the operator reconnects after one request was confirmed and another ended without registration
- **THEN** the refreshed table replaces its request row with the single registered bot under its manager
- **AND** cancelled, expired or invalidated requests disappear without creating bot rows
- **AND** a request that cannot be read shows an unavailable state and a retry action while other rows remain usable

### Requirement: Choose a manager explicitly

On **Gateways > Telegram**, an operator SHALL be able to enable or disable **Bot Management Mode** for a registered bot, see its management status separately from ordinary polling and identify the bots it manages. Explain that the manager can obtain and revoke their tokens. This role MUST grant no gateway administration through Telegram and MUST leave the bot's own agent connections unchanged.

#### Scenario: Start with a single token

- **WHEN** an operator registers the first bot or upgrades a gateway with existing bots
- **THEN** no bot becomes a gateway manager automatically, even if it supports management in Telegram
- **AND** the operator can still add a bot by token and can see how to enable a manager before using **Create managed bot**

#### Scenario: Enable a manager without an agent

- **WHEN** the operator explicitly enables the role and Telegram confirms support
- **THEN** the bot becomes available for creation even with no agents or enabled connections
- **AND** nobody can list gateway agents, configure connections or authorize registration by messaging it
- **AND** a failure to verify the mode shows a remedy and leaves manual registration available

### Requirement: Review a new bot before registration

Operators SHALL be able to start **Create managed bot** from **Gateways > Telegram** or an available agent's **Integrations > Connect > Telegram bot**. Choose a manager and request a name and username. Offer a link to Telegram's creation form. After the user confirms in Telegram, the operator MUST review the observed bot and creator before registering it. Neither the creator nor the manager's audience acquires access.

#### Scenario: Create from a selected agent

- **WHEN** the operator starts from Developer, even when other bots are selectable, and confirms the observed identities
- **THEN** registration requires no token entry and returns to Developer with the verified bot available for selection
- **AND** the bot is idle with no connections, directory additions, grants or changes to Telegram user restrictions
- **AND** only a separate **Connect** creates a disabled pair with empty grants, subject to the existing settings and enablement review

#### Scenario: Create before configuring agents

- **WHEN** the operator starts on the Telegram page and a user accepts the creation link
- **THEN** the operator can compare the actual username, numeric bot ID and creator's name and numeric ID with the intended identities
- **AND** registration requires no agent and shows the verified bot and its manager on success

#### Scenario: Decline or lose a request

- **WHEN** a match looks wrong, the operator cancels, the request expires or the manager becomes unavailable
- **THEN** the operator can see why registration has not completed and can cancel a live request or start again when ready
- **AND** the dashboard explains that cancelling or expiring a gateway request cannot undo creation in Telegram
- **AND** no late event can register the bot or give anyone access

### Requirement: Maintain managed credentials independently

Operators SHALL be able to rotate a managed bot's token with explicit confirmation and recover the current token through its manager without displaying it. The dashboard MUST distinguish recovery from revocation and explain the effects of disabling a manager or removing an account. Ordinary token replacement for the same bot MUST remain available.

#### Scenario: Recover after a lost response

- **WHEN** Telegram may have revoked the old token and the gateway cannot confirm the replacement
- **THEN** the operator sees an uncertain outcome and can recover the current token without revoking another one
- **AND** successful same-bot recovery preserves connections, assignments and eligible history

#### Scenario: Stop using a manager

- **WHEN** the operator disables management or removes the manager from the gateway
- **THEN** the operator sees the affected managed bots before confirmation and loses the corresponding manager actions
- **AND** the other accounts retain their own credentials, connections and history, and can continue using valid tokens
- **AND** removing a managed account removes its local credentials and connections without deleting the Telegram bot or affecting siblings
