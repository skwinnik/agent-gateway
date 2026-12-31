# Spec Delta

## MODIFIED Requirements

### Requirement: Manage independent Telegram bots

**Gateways > Telegram** SHALL list bots by verified identity and polling status. **Add bot** MUST require only a token. A new bot starts idle with no connections or grants. Bot controls MUST be limited to token replacement, shared health checks and removal. The page MUST link to connected agents and offer no bot-wide switch, agent picker or connection editor.

#### Scenario: Connect two bots

- **WHEN** an operator supplies a valid token for each of two bots before creating any agents
- **THEN** each shows its verified identity and a link to Agents for setup without requiring a default agent
- **AND** both bots stay idle and accept no agent requests
- **AND** changing one bot leaves the other bot and its conversations unchanged

#### Scenario: Follow a connection from a shared bot

- **WHEN** an operator opens a bot serving Developer and DevOps
- **THEN** the bot page identifies both agents by name and ID and links to their respective connections
- **AND** choosing DevOps opens that bot on the DevOps **Integrations** tab without changing either connection
- **AND** the bot page offers no controls for connecting, editing, toggling or disconnecting individual agents

#### Scenario: Warn about delivery limitations

- **WHEN** an operator configures a group or expects private topics on an agent's Telegram connection
- **THEN** settings show the bot's private topic support and warn when Telegram privacy or membership may prevent delivery of the requested messages
- **AND** an operator can see when Steer falls back to Queue

### Requirement: Check readiness before use

**Check readiness** SHALL show shared identity, polling and private topic results on the bot page. The agent's saved connection MUST show these results plus its own group delivery, reviewer verification, reaction and steering checks. Distinguish verified support, limitations, failures and unknowns. Each issue MUST identify the affected bot and, where applicable, the connection and location and suggest a remedy or explain the fallback.

#### Scenario: Check one connection on a shared bot

- **WHEN** a shared bot has a polling conflict and only DevOps has a group delivery warning
- **THEN** the group warning appears only on the DevOps connection
- **AND** a polling conflict appears on the bot and on both connections

#### Scenario: Check a bot with restricted group visibility

- **WHEN** a non-admin bot has privacy mode enabled in a group configured for All messages or original-request replies
- **THEN** the operator sees which messages might never arrive, how to change privacy mode and re-add the bot, and when admin rights matter for reviewer verification
- **AND** a passing token check alone cannot mark group delivery or live steering as verified

#### Scenario: Recheck after a change

- **WHEN** an operator rechecks after enabling private topics or repairing a group setting
- **THEN** the current results replace obsolete warnings without sending a test prompt, changing Telegram settings or widening access

### Requirement: Detect identities before granting access

Operators SHALL be able to open a saved connection under the agent's **Integrations** tab and enter a user, group or topic ID manually or choose **Detect from Telegram**. A short-lived code MUST identify the intended bot, agent and kind of target. Show the observed identity, destination agent and scope for operator confirmation. Detection alone MUST never grant access, activate ordinary processing or create agent history.

#### Scenario: Detect a group topic

- **WHEN** an operator requests topic detection and a participant sends `/connect@this_bot CODE` in Engineering's Builds topic
- **THEN** the dashboard shows the group and topic names when available and both numeric IDs
- **AND** only an explicit operator confirmation can apply the detected topic, with no automatic grant to the entire group or sender

#### Scenario: Detect an unlisted private user

- **WHEN** a user sends the matching private `/connect CODE` before having chat access
- **THEN** the operator can review that sender's ID and available display identity
- **AND** cancellation or expiry leaves the existing rules intact and the user cannot prompt the agent through detection

### Requirement: Grant private access independently

Private chats SHALL require an enabled connection with private chats enabled and a sender in that connection's **Allowed users** list. The list supports multiple users. An empty list grants nobody access. Private messages require no mention. Group membership and private access MUST confer no rights on each other.

#### Scenario: Use different audiences

- **WHEN** Anna and Boris have private access and only Chris has access to a selected group
- **THEN** Anna and Boris can each use private chats, including separate topics, but cannot invoke the bot in that group
- **AND** Chris can invoke it under the group's rules and gets no private access

### Requirement: Select groups and topics explicitly

Group requests SHALL require an enabled connection and a matching rule in that connection's **Allowed chats**. A group rule covers **All topics** or selected topics including General. A group without topics uses only the All topics assignment. An empty selection grants no access. Each topic can inherit or replace individual group settings within its own connection. A denial under the effective rule MUST end evaluation.

#### Scenario: Admit only one topic

- **WHEN** Engineering permits only Builds
- **THEN** even an allowed sender mentioning the bot in General, another topic or another group gets no response
- **AND** creating another topic does not grant access

#### Scenario: Narrow one topic within an open group

- **WHEN** a group allows everyone in all topics and Production overrides the audience with Anna alone
- **THEN** Boris cannot invoke the bot in Production even by mentioning it
- **AND** Boris retains the group defaults elsewhere

#### Scenario: Separate General from an ordinary group

- **WHEN** Developer covers All topics and Reviewer has an explicit assignment for General in a forum
- **THEN** General goes to Reviewer and new named topics go to Developer unless explicitly assigned
- **AND** a General assignment alone grants no access to messages in a group without topics

### Requirement: Route each conversation to one agent

Per bot, a private user SHALL have at most one connection across all private topics. Each group can have at most one All topics assignment and each actual topic at most one explicit assignment. Select the explicit topic first, otherwise use All topics. Determine ownership before checking enablement, access, response conditions or availability. An unassigned location gets no access. A failed check MUST never cause a second routing attempt.

#### Scenario: Share a bot across teams

- **WHEN** Anna has private access to Developer, DevOps covers All topics in Infrastructure and Reviewer owns Reviews
- **THEN** all of Anna's private topics reach Developer with separate histories, ordinary Infrastructure topics reach DevOps and Reviews reaches Reviewer
- **AND** losing Reviewer leaves Reviews unavailable while other routes still work

#### Scenario: Split private users without overlap

- **WHEN** Anna belongs to Developer and Boris belongs to DevOps on the same bot
- **THEN** their private messages reach only their respective agents
- **AND** assigning Anna to DevOps as well fails even if Developer or its private chats are disabled
- **AND** a second bot can assign Anna independently

#### Scenario: Reject conflicting group assignments

- **WHEN** an operator tries to assign a second All topics connection for Team or a second agent to Team's Production topic
- **THEN** the dashboard identifies the conflicting location and existing agent and keeps the saved assignments intact
- **AND** different audiences, disabled connections and unavailable agents do not relax these constraints

#### Scenario: Protect a restricted exception

- **WHEN** Developer accepts everyone in All topics and DevOps accepts only Anna in Production
- **THEN** Boris cannot invoke Developer or use its commands, steering or approvals in Production
- **AND** changing Developer's permissions cannot affect Production
- **AND** disabling DevOps or losing its agent leaves Production reserved and other topics unchanged

#### Scenario: Release a topic deliberately

- **WHEN** removing a topic, group rule or connection would expose a previously reserved topic to another agent
- **THEN** the dashboard shows the affected topic, successor agent and effective audience before confirmation
- **AND** cancellation preserves the reservation
- **AND** after removal future requests use the remaining All topics rule, or receive no access if none exists

### Requirement: Choose how busy conversations handle follow-ups

Operators SHALL set **While agent is busy** to Queue or Steer on each connection, with overrides for private chats, groups and individual group topics. Queue MUST retain accepted follow-ups in arrival order for separate turns. Steer MUST offer qualifying input to the current running turn. Other admitted messages MUST queue. The default is Steer with any accepted private follow-up eligible.

#### Scenario: Override the bot in one topic

- **WHEN** the bot's connection to Developer defaults to Steer, Engineering sets Queue and Builds overrides it with Steer
- **THEN** a private follow-up can steer without a tag, ordinary Engineering follow-ups wait and Builds applies its steering rules
- **AND** removing the Builds override restores Queue there

### Requirement: Authorize decisions independently of steering

**Who can approve in Telegram** SHALL govern tool decisions and fresh-context choices at connection, private, group and topic levels. Choose **Everyone with access** (default), **Request author only**, **Selected users** or **Nobody**. Telegram reviewers MUST have current conversation access and receive all offered options, including persistent grants and refusals. The dashboard and management API MUST retain all choices regardless of Telegram policy.

#### Scenario: Explain the scope of the setting

- **WHEN** an operator edits **Who can approve in Telegram**
- **THEN** the dashboard shows the guidance “Decisions can always be made through the gateway dashboard or management API.”

#### Scenario: Approve another participant's request

- **WHEN** Anna starts a task with author-only steering and Boris also has access
- **THEN** Boris can answer a pending decision by default, even though his follow-up would queue
- **AND** the decision neither changes ownership nor enters the queue

#### Scenario: Restrict decisions in Production

- **WHEN** only Anna can decide in Production
- **THEN** Boris can still submit permitted requests but cannot decide, and a listed reviewer without chat access also cannot decide
- **AND** clearing the selected reviewers disables Telegram decisions while preserving dashboard and management API access

#### Scenario: Use all offered options

- **WHEN** the runtime offers one-time and persistent choices and Boris can approve
- **THEN** he sees all those options and their scopes without needing another grant for persistent decisions
- **AND** no unavailable option is invented and no option is selected by default

#### Scenario: Restrict Telegram decisions to the request author

- **WHEN** only the request author may approve and Boris steers Anna's task under an explicit override
- **THEN** Anna keeps the Telegram decision right until that task ends, and Boris gets it when his own queued request starts

#### Scenario: Disable approvals in Telegram

- **WHEN** the effective setting is **Nobody**
- **THEN** no Telegram user, including the request author, can answer a tool permission or fresh-context choice in Telegram
- **AND** eligible users keep their existing message, command and steering rights
- **AND** the same pending decision remains available through Chats and the management API

## ADDED Requirements

### Requirement: Manage connections independently

A bot SHALL support multiple agents and an agent multiple bots, with one connection per pair. Under **Integrations** in `domain/gateway-agents`, **Connect bot** MUST keep the available agent fixed and offer registered bots without an existing connection to it. Each connection starts disabled with no grants. Operators MUST be able to inspect, edit, enable, disable and disconnect it there. Access and behavior settings inherit only within that connection.

#### Scenario: Choose the first bot

- **WHEN** an operator chooses **Connect bot** before registering any bots
- **THEN** the dashboard links to **Add bot** under **Gateways > Telegram**
- **AND** registration alone creates no connection or access
- **AND** the operator can return to the same agent and explicitly choose the verified bot by username and numeric ID

#### Scenario: Configure two agents on one bot

- **WHEN** an operator connects a bot to Developer and opens **Connect bot** on DevOps
- **THEN** that bot remains selectable on DevOps and cannot be connected twice to Developer
- **AND** each agent's card identifies the bot, its polling status, the connection's enabled state, assigned users and group or topic coverage
- **AND** opening Settings identifies both endpoints and lets the operator set users, groups, topics, response conditions, Queue or Steer and approval rights without an agent selector
- **AND** before confirming **Enable**, the operator sees the agent, effective audience and topic exceptions, including reservations held by disabled connections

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
- **THEN** the bot's link identifies the deleted agent by ID and opens the retained connection with only disable and disconnect actions
- **AND** disconnecting requires review of the affected topics, successor and audience or loss of access
- **AND** cancelling preserves the reservation and no action recreates the agent

#### Scenario: Pause the last enabled connection

- **WHEN** an operator disables the only enabled connection on a shared bot
- **THEN** the bot returns to idle and accepts no ordinary requests, even from previously allowed users
- **AND** each connection keeps its settings and reservations
- **AND** enabling one connection again leaves the others disabled
