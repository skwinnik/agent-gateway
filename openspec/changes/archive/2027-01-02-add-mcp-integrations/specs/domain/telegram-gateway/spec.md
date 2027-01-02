# Spec Delta

## MODIFIED Requirements

### Requirement: Manage independent Telegram bots

**Gateways > Telegram** SHALL list bots by verified identity and polling status in a tree table. **Add bot** MUST group **Add by token** (only a token required) and **Create managed bot** in one menu. A new bot starts idle with no connections or grants. Account controls MUST be limited to credentials, shared checks, removal and the managed bot operations below. The page MUST link to connected agents and offer no bot-wide activation switch, agent picker or connection editor.

#### Scenario: Connect two bots

- **WHEN** an operator supplies a valid token for each of two bots before creating any agents
- **THEN** each shows its verified identity and a link to Agents for setup without requiring a default agent
- **AND** both bots stay idle and accept no agent requests
- **AND** changing one bot leaves the other bot and its conversations unchanged

#### Scenario: Follow a connection from a shared bot

- **WHEN** an operator opens a bot serving Developer and DevOps
- **THEN** the Agents tab lists both agents directly under the tabs, distinguishes duplicate names and links to their respective connections without displaying IDs
- **AND** activating the DevOps row opens that bot on the DevOps **Gateways** tab without changing either connection
- **AND** the bot page offers no controls for connecting, editing, toggling or disconnecting individual agents

#### Scenario: Warn about delivery limitations

- **WHEN** an operator configures a group or expects private topics on an agent's Telegram connection
- **THEN** settings show the bot's private topic support and warn when Telegram privacy or membership may prevent delivery of the requested messages
- **AND** an operator can see when Steer falls back to Queue

#### Scenario: Choose a registration method

- **WHEN** an operator opens the empty or populated Telegram list
- **THEN** the toolbar shows only **Add bot** without a setup paragraph or separate creation button
- **AND** opening its menu offers token verification and managed creation
- **AND** while a ready manager is missing or management data is unavailable, the managed option is disabled with a brief explanation inside the menu and token registration remains available

#### Scenario: Inspect connected agents

- **WHEN** a bot has saved connections, including a disabled one
- **THEN** each current agent row shows only the agent icon, disambiguated name and the same readiness as the Agents list in `domain/gateway-agents`
- **AND** hovering over, focusing or tapping **Error** or **Not ready** shows the same cause and recovery guidance as the Agents list without opening the connection
- **AND** clicking the rest of the row, including **Ready**, or activating the name by keyboard opens the corresponding agent and bot connection
- **AND** the tab omits the duplicate **Connected agents** heading, the idle setup instruction and management actions
- **AND** a retained connection for a deleted agent keeps its **Deleted agent** label and cleanup link

#### Scenario: Choose an agent when none are connected

- **WHEN** the bot has no connected agents
- **THEN** the empty state links to the agent list and explains that the operator can choose an agent to connect to this bot
- **AND** the instruction avoids tab names, button labels and step-by-step menu paths

### Requirement: Review a new bot before registration

Operators SHALL be able to start **Create managed bot** from **Gateways > Telegram > Add bot** or an available agent's **Gateways > Connect > Telegram bot**. Choose a manager and request a name and username. Offer a link to Telegram's creation form. After the user confirms in Telegram, the operator MUST review the observed bot and creator before registering it. Neither the creator nor the manager's audience acquires access.

#### Scenario: Create from a selected agent

- **WHEN** the operator starts from Developer, even when other bots are selectable, and confirms the observed identities
- **THEN** registration requires no token entry and returns to Developer with the verified bot available for selection
- **AND** the bot is idle with no connections, directory additions, grants or changes to Telegram user restrictions
- **AND** only a separate **Connect** creates a disabled pair with empty grants, subject to the existing settings and enablement review

#### Scenario: Create before configuring agents

- **WHEN** the operator selects **Add bot > Create managed bot** with a ready manager and a user accepts the creation link
- **THEN** the operator can compare the actual username, numeric bot ID and creator's name and numeric ID with the intended identities
- **AND** registration requires no agent and shows the verified bot and its manager on success

#### Scenario: Decline or lose a request

- **WHEN** a match looks wrong, the operator cancels, the request expires or the manager becomes unavailable
- **THEN** the operator can see why registration has not completed and can cancel a live request or start again when ready
- **AND** the dashboard explains that cancelling or expiring a gateway request cannot undo creation in Telegram
- **AND** no late event can register the bot or give anyone access

### Requirement: Maintain managed credentials independently

The dashboard SHALL select credential actions by the bot's immediate manager relationship. Only **Rotate token** is offered for a linked bot. It MUST require explicit confirmation of revocation, with no disclosure of credentials. For accounts without a parent, the manual replacement button beside **Bot token** MUST read **Change**. The dashboard MUST explain the effects of disabling a manager or removing an account.

#### Scenario: Choose the action at any depth

- **WHEN** Studio manages Team and Team manages Ops
- **THEN** Studio's **Configure** tab offers only **Change** under **Bot token** and selecting it opens the **Change token** dialog
- **AND** Team and Ops offer only **Rotate token** on **Configure** and on the corresponding agent **Gateways** cards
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

### Requirement: Manage connections independently

A bot SHALL support multiple agents and an agent multiple bots, with one connection per pair. Under **Gateways** in `domain/gateway-agents`, **Connect > Telegram bot** MUST keep the available agent fixed and offer registered bots without an existing connection to it. Each connection starts disabled with no grants. Each pair MUST offer inspection, editing, disconnection and a switch to review turning it on or off. Access and behavior settings inherit only within that connection.

#### Scenario: Choose the first bot

- **WHEN** an operator chooses **Connect > Telegram bot** before registering any bots
- **THEN** the dashboard links to **Add bot** under **Gateways > Telegram**
- **AND** registration alone creates no connection or access
- **AND** the operator can return to the same agent and explicitly choose the verified bot by username

#### Scenario: Configure two agents on one bot

- **WHEN** an operator connects a bot to Developer and opens **Connect > Telegram bot** on DevOps
- **THEN** that bot remains selectable on DevOps and cannot be connected twice to Developer
- **AND** each agent's card identifies the bot, its polling status, the connection's enabled state, assigned users and group or topic coverage
- **AND** opening Settings identifies both endpoints and lets the operator set users, groups, topics, response conditions, Queue or Steer and approval rights without an agent selector
- **AND** before confirming enablement, the operator sees the agent, effective audience and topic exceptions, including reservations held by disabled connections

#### Scenario: Enable the first connection

- **WHEN** an operator enables Developer with private access for Anna while DevOps remains disabled
- **THEN** Anna can reach Developer without a second activation step on the bot page
- **AND** DevOps keeps its reservations and cannot receive requests

#### Scenario: Reuse an agent on another bot

- **WHEN** Developer connects to a second bot after receiving private and group grants on the first
- **THEN** the second connection starts empty and can have different review and steering rules
- **AND** removing either connection keeps the agent, both bot accounts, unrelated connections and prior chat history

#### Scenario: Clean up a deleted agent's connection

- **WHEN** a bot retains a reserved topic for a deleted agent
- **THEN** the bot's link shows **Deleted agent** and opens the retained connection with only disable and disconnect actions
- **AND** disconnecting requires review of the affected topics, successor and audience or loss of access
- **AND** cancelling preserves the reservation and no action recreates the agent

#### Scenario: Pause the last enabled connection

- **WHEN** an operator disables the only enabled connection on a shared bot
- **THEN** the bot returns to idle and accepts no ordinary requests, even from previously allowed users
- **AND** each connection keeps its settings and reservations
- **AND** enabling one connection again leaves the others disabled

#### Scenario: Switch one connection during review

- **WHEN** the operator activates the switch for one agent and bot
- **THEN** the existing review opens for that pair and the switch continues to show its saved value
- **AND** the connection has no separate enabled badge or enable/disable button and its bot polling status stays visible
- **AND** cancellation sends no change, stale review cannot authorize a change and a failed save never presents an unconfirmed state as saved
- **AND** confirmation applies once to the reviewed pair without changing another pair

#### Scenario: Keep disabled and retained connections safe

- **WHEN** the agent is unavailable or deleted
- **THEN** an inactive connection cannot be enabled
- **AND** an enabled connection can still be disabled with confirmation and a retained connection can be disconnected after review
