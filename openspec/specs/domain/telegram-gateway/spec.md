# domain/telegram-gateway Specification

## Purpose

Let operators connect several Telegram bots to agents and control who can start, steer and approve work in each conversation.

## Requirements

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

Operators SHALL be able to start **Detect from Telegram** in **Gateways > Telegram > Users & Groups** or from a rule dropdown. A short-lived command MUST identify the selected bot and target kind. Show the observed identity and scope for confirmation. Confirming a directory entry MUST only save that identity and, when launched from a rule, select it in the draft. Detection MUST NOT grant access, activate ordinary processing or create agent history.

#### Scenario: Detect a group topic

- **WHEN** an operator requests topic detection and a participant sends `/connect@this_bot CODE` in Engineering's Builds topic
- **THEN** the dashboard shows the group and topic names when available and both numeric IDs
- **AND** confirming saves Builds under Engineering, including the parent group if missing, without adding the sender or assigning the group or topic to an agent

#### Scenario: Detect an unlisted private user

- **WHEN** a user sends the matching private `/connect CODE` before having chat access
- **THEN** the operator can review that sender's ID and available display identity
- **AND** cancellation or expiry leaves the directory and existing rules intact and the user cannot prompt the agent through detection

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

### Requirement: Combine audience and response conditions

For every admitted group or topic the operator SHALL choose **Everyone** or **Selected users** independently of **All messages** or **Mentions and replies**. Selected users with no entries MUST admit nobody. Only eligible senders satisfying the response condition, including the active-request exception below, can start, queue or steer work. Ignored messages MUST leave no conversation, history, agent context, queue entry, reaction or reply.

#### Scenario: Evaluate every combination in a group and in a topic

- **WHEN** Anna is selected, Boris is unlisted and both send plain and addressed messages in an allowed location
- **THEN** the gateway admits the following senders under each effective combination

| Allowed users  | Respond to           | Plain text     | Addressed text |
| -------------- | -------------------- | -------------- | -------------- |
| Everyone       | All messages         | Anna and Boris | Anna and Boris |
| Everyone       | Mentions and replies | Nobody         | Anna and Boris |
| Selected users | All messages         | Anna           | Anna           |
| Selected users | Mentions and replies | Nobody         | Anna           |

#### Scenario: Address a specific bot

- **WHEN** Mentions and replies is selected for ordinary agent input outside the active-request exception
- **THEN** a mention anywhere in the message, a command explicitly addressed to this bot or a direct reply to this bot counts as addressed
- **AND** a bare command, a different bot's mention or an ordinary reply to a person does not qualify by itself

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

### Requirement: Share history only within a Telegram conversation

Each bot SHALL maintain independent history and agent context per chat and topic, including a separate conversation for messages outside named topics. All eligible participants in the same group conversation MUST share its context. The agent and operator MUST be able to distinguish the authors of accepted messages, including queued messages and corrections.

#### Scenario: Continue a shared plan

- **WHEN** Anna requests a plan in Builds and Boris asks to add a step there after completion
- **THEN** the agent can use Anna's plan and identify Boris as the second author
- **AND** another topic, another group or another bot using the same agent has independent context

#### Scenario: Separate private histories

- **WHEN** Anna alternates between two private topics and an unthreaded conversation and Boris uses the same bot
- **THEN** all four histories remain separate and each resumes its own context after restart subject to agent session recovery

### Requirement: Choose how busy conversations handle follow-ups

Operators SHALL set **While agent is busy** to Queue or Steer on each connection, with overrides for private chats, groups and individual group topics. Queue MUST retain accepted follow-ups in arrival order for separate turns. Steer MUST offer qualifying input to the current running turn. Other admitted messages MUST queue. The default is Steer with any accepted private follow-up eligible.

#### Scenario: Override the bot in one topic

- **WHEN** the bot's connection to Developer defaults to Steer, Engineering sets Queue and Builds overrides it with Steer
- **THEN** a private follow-up can steer without a tag, ordinary Engineering follow-ups wait and Builds applies its steering rules
- **AND** removing the Builds override restores Queue there

### Requirement: Limit who and what can steer group work

Group Steer MUST default to **Request author only** and either a mention of this bot or a direct reply to the message that started the active turn. **Everyone with access** MUST be selectable. Operators SHALL be able to select any accepted message or any nonempty combination of mention, reply to original request and reply to this bot. A correction MUST preserve the initiating message and its author.

#### Scenario: Preserve ownership despite other messages

- **WHEN** Anna starts work in All messages mode and Boris mentions the bot or replies to Anna's original request
- **THEN** Boris's messages queue and Anna can still steer by either trigger
- **AND** Anna's plain message or reply only to the bot queues by default
- **AND** when Boris's queued request starts, Boris becomes its author and only a reply to that request matches the original-request trigger

#### Scenario: Broaden steering explicitly

- **WHEN** a topic grants Everyone with access the ability to steer only on replies to the bot
- **THEN** Boris can steer Anna's turn with a direct reply to that bot, while a mention alone queues
- **AND** selecting Any accepted message still excludes senders who lack access

### Requirement: Recognize an eligible reply to the active request

Under Mentions and replies, a direct untagged reply to the current initiating message SHALL count as addressed only while Steer is selected, the original-request trigger is enabled and the sender can steer that request. Bot, chat, topic and user access MUST always pass. Any accepted message alone MUST NOT broaden admission. Apply the normal delivery and queue fallback rules after this check.

#### Scenario: Compare the two response modes

- **WHEN** Anna and Boris have access, Anna has a running task with the default group steering policy and a compatible agent, and each row is evaluated independently
- **THEN** the following outcomes apply in that conversation

| Input                                 | Mentions and replies, Anna | Mentions and replies, Boris | All messages, Anna | All messages, Boris |
| ------------------------------------- | -------------------------- | --------------------------- | ------------------ | ------------------- |
| Mention this bot                      | Steer                      | Queue                       | Steer              | Queue               |
| Reply only to Anna's original request | Steer                      | Ignore                      | Steer              | Queue               |
| Reply only to this bot                | Queue                      | Queue                       | Queue              | Queue               |
| Plain text                            | Ignore                     | Ignore                      | Queue              | Queue               |

#### Scenario: Expire the exception

- **WHEN** the original task has ended, another request has taken over, Queue is selected or the original-request trigger is off
- **THEN** a reply only to that original message cannot bypass Mentions and replies
- **AND** replying to another correction, a quoted copy or a different topic never matches that request

#### Scenario: Change who can steer

- **WHEN** Everyone with access can steer by replying to the original request
- **THEN** Boris's direct reply also qualifies while Anna's request is active
- **AND** a participant outside the effective allowed users remains excluded

### Requirement: Show the disposition of accepted messages

The bot SHALL mark the sender's original message with ✍️ when queued, 👀 when its turn starts and ⚡ only when the agent confirms steering. A queued request MUST change to 👀 on promotion. If the chat disallows a reaction, the sender MUST be able to check progress through `/status` and `/queue`. An ignored input MUST get no acknowledgement.

#### Scenario: An attempted correction falls back to the queue

- **WHEN** the current agent cannot steer and the correction is queued
- **THEN** the bot requests ✍️ on the correction, replaces it with 👀 on promotion and never marks it ⚡

#### Scenario: Confirm a correction separately

- **WHEN** Anna successfully steers her task while Boris has a queued request
- **THEN** the correction gets ⚡, Anna's initiating message retains 👀 and Boris's message retains ✍️ until its turn starts

### Requirement: Allow conversation commands for everyone with access

Every user with access to the current private chat, group or topic SHALL be able to use `/status`, `/queue`, `/stop` and `/new` there, regardless of steering or approval rights. Status MUST report the current state and queue size. Queue MUST show the ordered waiting requests and whether dispatch is paused. Commands MUST stay within this location and MUST NOT become agent input.

#### Scenario: Inspect or stop another user's task

- **WHEN** Boris has access but cannot steer or approve Anna's active request
- **THEN** he can check its status, inspect the queue and request Stop for that turn
- **AND** Stop invalidates pending decisions and pauses waiting work under `system/turn-api` without implying that earlier actions were undone

#### Scenario: Start a separate conversation safely

- **WHEN** an allowed participant issues `/new` in an idle topic with an empty queue
- **THEN** the next request there starts with fresh context and the prior history remains reviewable in Chats
- **AND** other topics retain their current sessions, history and queues

#### Scenario: Protect waiting and active work

- **WHEN** `/new` arrives while work or a decision is active, or while any request waits, including in a paused queue
- **THEN** the bot explains why it cannot reset yet and preserves all work and history
- **AND** a sender without access to the location cannot invoke any of the four commands or inspect its state

### Requirement: Authorize decisions independently of steering

**Who can approve in Telegram** SHALL govern tool decisions and fresh-context choices at connection, private, group and topic levels. Choose **Everyone with access** (default), **Request author only**, **Selected users** or **Nobody**. Telegram reviewers MUST have current conversation access and receive all offered options, including persistent grants and refusals. The dashboard and management API MUST retain all choices regardless of Telegram policy.

#### Scenario: Explain the scope of the setting

- **WHEN** an operator edits **Who can approve in Telegram** for the connection, private chats, a group or a topic
- **THEN** the control omits the repeated reminder about dashboard and management API decisions
- **AND** when **Everyone with access** applies directly or through inheritance, a warning explains that participants can make persistent choices affecting others
- **AND** restricting Telegram decisions leaves dashboard and management API choices available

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

### Requirement: Save Telegram users, groups and topics once

**Gateways > Telegram > Users & Groups** SHALL list saved users and groups with their topics across all bots and agents on the gateway. Lists and dropdowns MUST use names or descriptive placeholders for unnamed entries and distinguish duplicate names without showing IDs. Operators MUST be able to add each kind through a registered bot without an agent or connection. The directory MUST survive restarts and removal of the originating connection or bot.

#### Scenario: Add a user before creating an agent

- **WHEN** an operator opens **Users & Groups**, chooses **Add user** and selects a registered bot
- **THEN** the dashboard shows the command to send in private and lets the operator review the first matching sender before saving
- **AND** after confirmation and restart that user is selectable on a different bot without repeating the command
- **AND** if no bot is registered the page still lists saved entries and offers **Add bot** to start detection

#### Scenario: Add a group without collecting its members

- **WHEN** an operator chooses **Add group** and confirms a command received in Engineering
- **THEN** Engineering appears once with its chat ID and available title
- **AND** no member, topic or All topics assignment is added by that confirmation

#### Scenario: Recognize a renamed entry

- **WHEN** the operator confirms the same Telegram identity with a new name through another bot
- **THEN** the existing entry displays the updated name and retains its ID and all existing rule references
- **AND** two different IDs with the same name remain distinguishable

### Requirement: Choose Telegram identities from rule dropdowns

Connection settings SHALL use dropdowns for private users, selected group and topic audiences, selected approvers at every level, groups and explicit topics. The dashboard MUST offer no manual ID entry. Only the current group's topics are eligible. Each dropdown MUST offer the relevant **Add user**, **Add group** or **Add topic** action even when empty. Selections MUST remain local to the draft until the operator saves the rule.

#### Scenario: Reuse saved users in several rules

- **WHEN** an operator selects two saved users for private access, one for a group audience and one as a topic approver
- **THEN** each list shows selected names, allows removal and prevents duplicates within that list
- **AND** the same numbered names distinguish users with matching names in dropdowns and selections
- **AND** the same person can appear independently in several lists without inheriting access or approval rights from another rule

#### Scenario: Select a topic within its group

- **WHEN** Engineering and Support both have a topic numbered 8 and the operator selects Engineering
- **THEN** only Engineering's saved topics are offered, with General distinct from the **All topics** scope
- **AND** replacing the group cannot carry any of its topic selections or overrides into Support
- **AND** selecting a reserved entry still requires the existing conflict and move review before reassignment

#### Scenario: Add an entry without leaving an unfinished rule

- **WHEN** an operator with unsaved edits starts an add action inside a dropdown
- **THEN** the matching command flow opens for that kind and connection's bot, limited to the selected group for a topic
- **AND** confirmation saves the entry and selects it once in the originating field while preserving other selections and edits
- **AND** cancelling or letting the command expire changes neither the draft nor the directory
- **AND** discarding the draft after confirmation keeps the directory entry and leaves the saved rule unchanged

#### Scenario: Open a rule whose IDs are absent from the directory

- **WHEN** a saved rule contains a user, group or topic that has no directory entry
- **THEN** the existing selection shows an unknown user, group or topic label and can be retained or removed without typing an ID
- **AND** opening or saving the rule never imports entries or silently clears selections
- **AND** confirming the same identity later supplies its display name without adding a duplicate selection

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

### Requirement: Follow an agent's work in Telegram

Participants SHALL see replies and tool activity in order while the agent works. Each distinct assistant reply MUST have its own message that grows in place. Consecutive tool calls SHALL share one updating message with one line per call, subject to the length limits in `system/telegram-delivery`. Finishing a turn MUST leave its messages in place without repeating the answer.

#### Scenario: See two replies around two tools

- **WHEN** an agent writes a short progress note, starts two calls, then writes a short final answer
- **THEN** the note is visible while work continues and the tool message appears before the final answer
- **AND** the conversation ends with exactly three bot messages in that order, with two lines in the middle message

#### Scenario: Follow one response as it grows

- **WHEN** the agent writes part of a reply, continues writing it and later starts a distinct reply without a tool in between
- **THEN** the participant sees the partial text before completion and the same message grows to contain the full first reply
- **AND** the second reply starts separately even if the texts contain no intervening whitespace

#### Scenario: Follow another series of calls

- **WHEN** a new call starts after an intervening reply and a call from the first series finishes late
- **THEN** the new call appears below the intervening reply in a new tool message
- **AND** the late result updates its original line without moving or duplicating the call

### Requirement: Limit tool progress to the action and status

In private chats, groups and topics each progress line MUST show only the action type and current status. The bot MUST exclude tool titles, identifiers, commands, arguments, paths, output and permission details from these lines. Progress MUST leave the separate review flow under **Authorize decisions independently of steering** unchanged.

#### Scenario: See two calls of the same type

- **WHEN** two execution calls with different commands finish in reverse order
- **THEN** both appear in start order, each on its own line, and only the corresponding status changes at each completion
- **AND** even an authorized reviewer sees only the type and status in ordinary progress messages

#### Scenario: Receive incomplete tool information

- **WHEN** an agent supplies a title but omits the action type and status
- **THEN** the line reads `Tool status unknown`
- **AND** a later update can supply either field without clearing the other or inferring success from the end of the turn

#### Scenario: Scan several updates

- **WHEN** a read finishes while another tool is running
- **THEN** each call has one short line such as `Read completed` or `Execute in progress`
- **AND** later updates stay on the corresponding line under `system/telegram-delivery`

### Requirement: Indicate active work in Telegram

The bot SHALL request Telegram's typing indicator while preparing or running a request, including time spent executing tools. It MUST pause the indicator while waiting for permission, a fresh-context decision or reconnection. A waiting request in the queue MUST NOT trigger typing.

#### Scenario: Wait through a long tool call

- **WHEN** a request starts and a tool continues running after the bot posts a progress update
- **THEN** the bot keeps indicating activity in the same conversation even if no more text arrives for a while

#### Scenario: Pause and resume

- **WHEN** a request pauses for review or loses its live connection
- **THEN** the bot stops refreshing the indicator and resumes only when active work continues
- **AND** cancellation, completion, failure or an unknown outcome ends refreshes for that request even with waiting messages in the queue

### Requirement: Compare Telegram assignments before saving

The dashboard SHALL identify the bot and show one **Before** and **After** comparison per moved assignment or released topic. Each comparison MUST identify the affected private user or group and topic scope, the current and resulting agents, connection states and audience. It MUST make changed values apparent without relying on color and distinguish reservation from effective access. The draft preview and confirmation MUST agree.

#### Scenario: Move a private user between enabled connections

- **WHEN** the operator selects Pavel on Gateway Coder while Agent holds Pavel's private assignment on the same bot and chooses **Review move**
- **THEN** one section identifies Pavel as the private user and shows **Agent** under **Before** and **Gateway Coder** under **After**
- **AND** the changed agent stands out while the enabled connections and unchanged private access remain clear without repeating Pavel as a list on each side
- **AND** a separate warning explains that changing agents stops affected work and the next eligible request starts a fresh conversation
- **AND** other assignments on this bot are not presented as moving

#### Scenario: Compare a group default and a restricted topic

- **WHEN** an edit moves **All topics** in Engineering to a new agent and another edit in the same draft moves a specific topic
- **THEN** the group default and explicit topic have distinct comparisons, each naming its own scope
- **AND** a change from selected users to **Everyone** or **Nobody** is explicit, including the names of selected users
- **AND** the review identifies exceptions that stay reserved and distinguishes **General** from **All topics**

#### Scenario: Review an inactive assignment

- **WHEN** a previous owner was deleted or unavailable, a connection is disabled or private chats are disabled
- **THEN** the relevant side identifies that condition separately from the configured audience and makes any resulting lack of access clear
- **AND** an inactive reservation never appears free or routed to another agent
- **AND** names that repeat or are missing use the same distinguishing labels as the directory and agent lists

#### Scenario: Review a release and a move together

- **WHEN** a draft moves a private user and releases two explicit topics
- **THEN** the review distinguishes each release from the move and shows the previous owner alongside the resulting group default and audience or **No access** if no rule remains
- **AND** a release that keeps the same owner does not claim that a change of agent occurred
- **AND** a release-only review shows the same comparison and retains its own confirmation action

#### Scenario: Read a comparison at different widths

- **WHEN** an operator reviews long agent names or several affected scopes
- **THEN** wide layouts pair the two labelled columns for each scope and narrow layouts stack **Before** above **After** within that scope
- **AND** the labels, consequences, cancel and confirm actions remain reachable without horizontal scrolling

#### Scenario: Confirm only the reviewed change

- **WHEN** the operator opens the review and cancels
- **THEN** no write occurs, saved assignments stay intact and the draft remains editable
- **AND** explicit confirmation of a current draft applies the reviewed settings and moves once under `system/telegram-management-api`
- **AND** stale or conflicting assignments require a fresh review and cannot be silently retried

### Requirement: Read bot-generated details in Telegram

The bot SHALL use short status phrases or grouped lines for generated messages without middle-dot separators or substitute punctuation chains. It MUST preserve supplied content, message order, review choices and the existing limits on disclosure.

#### Scenario: Identify a waiting request

- **WHEN** an eligible participant sends `/queue` with several waiting requests
- **THEN** the ordered entries keep each sender and ID associated with a separately labelled message number, with any paused state still visible

#### Scenario: Inspect a protected decision

- **WHEN** an eligible reviewer opens a tool request or a fresh-context decision privately
- **THEN** separate lines identify the request, sender, chat and topic before the protected details and choices
- **AND** no additional details appear in the shared conversation
