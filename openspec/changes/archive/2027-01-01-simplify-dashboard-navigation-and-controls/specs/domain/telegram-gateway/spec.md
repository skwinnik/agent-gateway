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
- **AND** activating the DevOps row opens that bot on the DevOps **Integrations** tab without changing either connection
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

### Requirement: Inspect bots by manager

The **Gateways > Telegram** table SHALL show each registered bot once, with **Bot**, **Status**, **Polling**, **Management** and **Agents** columns. Standalone bots and managers with no parent belong at the top level. Each managed bot MUST appear under its immediate manager, including when it manages other bots. Branches SHALL start expanded and support keyboard operation at any depth. The **Status** column MUST carry any collapsed branch attention count.

#### Scenario: Trace a nested manager

- **WHEN** Studio manages Team, Team manages Ops and Support has no manager
- **THEN** Studio and Support are the roots, Team appears under Studio and Ops appears under Team
- **AND** each row shows the verified username linked to the account and its connected agent names or an empty state
- **AND** usernames have no decorative Telegram icon and the hierarchy retains its disclosure arrows and indentation
- **AND** expanding or collapsing a branch leaves the operator on the list and preserves the other branches across refreshes

#### Scenario: Find issues inside a collapsed branch

- **WHEN** a collapsed branch contains a bot needing both connection review and token recovery and a request awaiting review
- **THEN** its manager shows **2 need attention** in **Status** beside its own status, counting distinct hidden rows including those under nested managers
- **AND** the count updates on refresh without changing the manager's own status or expanding the branch
- **AND** expanding the branch removes that summary from the manager and the **Bot** cell never contains it

#### Scenario: Disable and then remove a manager

- **WHEN** Studio manages Team, Team manages Ops and the operator disables management on Studio
- **THEN** Studio shows management as **Off** and Team and Ops retain their positions and independent polling states
- **AND** after Studio is removed, Team becomes a root and Ops remains under Team

### Requirement: Explain each bot's status in the list

Each bot row SHALL show text badges for its own operating status and separate review states. The corresponding badge tooltips MUST contain diagnostic explanations and recovery details in place of inline descriptions. Ordinary polling and readiness to manage other bots MUST remain separately visible. An unavailable manager MUST NOT make a working child appear offline. **Ready** for ordinary polling MUST NOT imply that an agent, audience or delivery check passed.

#### Scenario: Distinguish polling from management

- **WHEN** an idle manager is ready to register bots and its child is polling normally
- **THEN** the manager shows **Idle** for ordinary work and **Ready** for management, and the child shows **Ready** with **Polling**
- **AND** if management fails, the **Management** cell shows **Error** and its tooltip gives the reason while the child retains its own status

#### Scenario: Identify a bot that needs intervention

- **WHEN** polling fails or a token needs recovery
- **THEN** the affected row shows **Not ready** and its tooltip explains the cause, including **Token recovery** when required
- **AND** a reported user change shows **Review connections** on the registered bot even if token recovery is also required
- **AND** the row continues to show the actual polling state, including **Idle** for paused connections and **Connecting** during startup

#### Scenario: Inspect overlapping diagnostics

- **WHEN** a bot needs token recovery, has a polling diagnostic and requires connection review
- **THEN** the **Not ready** tooltip includes both the recovery reason and the polling diagnostic while **Review connections** remains visible
- **AND** hover, keyboard focus or a tap on a diagnostic badge reveals the associated details without navigating or changing any bot
- **AND** closing the tooltip leaves the status, polling state and branch unchanged

### Requirement: Choose a manager explicitly

On **Gateways > Telegram**, a registered bot's Configure tab SHALL offer one **Bot Management Mode** switch for the saved setting. Operators MUST be able to distinguish management readiness from ordinary polling and identify the bots it manages. Explain that the manager can obtain and revoke their tokens. This role MUST grant no gateway administration through Telegram and MUST leave the bot's own agent connections unchanged.

#### Scenario: Start with a single token

- **WHEN** an operator registers the first bot or upgrades a gateway with existing bots
- **THEN** no bot becomes a gateway manager automatically, even if it supports management in Telegram
- **AND** the operator can still add a bot by token and can see the manager prerequisite inside **Add bot** before using **Create managed bot**

#### Scenario: Enable a manager without an agent

- **WHEN** the operator explicitly enables the role and Telegram confirms support
- **THEN** the bot becomes available for creation even with no agents or enabled connections
- **AND** nobody can list gateway agents, configure connections or authorize registration by messaging it
- **AND** a failure to verify the mode shows a remedy and leaves manual registration available

#### Scenario: Review a management change

- **WHEN** the operator activates the management switch
- **THEN** the dashboard opens confirmation with the token authority for enablement or the effects and affected bots for disablement
- **AND** the switch shows the saved setting throughout review and there is no separate on/off badge or enable/disable button
- **AND** cancelling leaves the bot unchanged and a confirmed change applies only to the reviewed account and revision

#### Scenario: Distinguish management health from the saved setting

- **WHEN** the saved mode is enabled but management is connecting or has failed
- **THEN** the switch stays on and management health remains identifiable separately
- **AND** the operator can inspect a failure and retry management without changing ordinary connections
- **AND** the dashboard blocks changes based on a mismatched account revision

### Requirement: Review a new bot before registration

Operators SHALL be able to start **Create managed bot** from **Gateways > Telegram > Add bot** or an available agent's **Integrations > Connect > Telegram bot**. Choose a manager and request a name and username. Offer a link to Telegram's creation form. After the user confirms in Telegram, the operator MUST review the observed bot and creator before registering it. Neither the creator nor the manager's audience acquires access.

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

### Requirement: Manage connections independently

A bot SHALL support multiple agents and an agent multiple bots, with one connection per pair. Under **Integrations** in `domain/gateway-agents`, **Connect > Telegram bot** MUST keep the available agent fixed and offer registered bots without an existing connection to it. Each connection starts disabled with no grants. Each pair MUST offer inspection, editing, disconnection and a switch to review turning it on or off. Access and behavior settings inherit only within that connection.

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
