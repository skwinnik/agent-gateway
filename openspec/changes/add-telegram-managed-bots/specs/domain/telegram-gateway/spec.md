# Spec Delta

## MODIFIED Requirements

### Requirement: Manage independent Telegram bots

**Gateways > Telegram** SHALL list bots by verified identity and polling status. **Add bot** MUST require only a token. A new bot starts idle with no connections or grants. Account controls MUST be limited to credentials, shared checks, removal and the managed bot operations below. The page MUST link to connected agents and offer no bot-wide activation switch, agent picker or connection editor.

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
