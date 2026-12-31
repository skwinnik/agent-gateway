# domain/telegram-gateway Specification

## Purpose

Let operators connect several Telegram bots to agents and control who can start, steer and approve work in each conversation.

## Requirements

### Requirement: Manage independent Telegram bots

The dashboard SHALL offer **Gateways > Telegram** with **Add bot**, a list of bots, their connection status and default agent, and settings for each bot. Operators MUST be able to verify and replace a token, edit rules, enable or disable a bot and remove a connection. A new bot MUST have no access grants. Enabling one MUST make its effective audience and agent visible to the operator.

#### Scenario: Connect two bots

- **WHEN** an operator supplies a valid token and a default agent for each of two bots
- **THEN** each shows its verified identity and separate private and group settings
- **AND** changing one bot leaves the other bot and its conversations unchanged

#### Scenario: Warn about delivery limitations

- **WHEN** an operator configures a group or expects private topics
- **THEN** settings show the bot's private topic support and warn when Telegram privacy or membership may prevent delivery of the requested messages
- **AND** an operator can see when Steer falls back to Queue

### Requirement: Check readiness before use

Operators SHALL be able to run **Check readiness** on a saved bot and see separate results for identity, polling conflicts, private topics, group delivery, reviewer verification, reactions and steering. The dashboard MUST distinguish verified support, limitations, failures and unknowns. Each issue MUST identify the affected scope and suggest a remedy or explain the fallback.

#### Scenario: Check a bot with restricted group visibility

- **WHEN** a non-admin bot has privacy mode enabled in a group configured for All messages or original-request replies
- **THEN** the operator sees which messages might never arrive, how to change privacy mode and re-add the bot, and when admin rights matter for reviewer verification
- **AND** a passing token check alone cannot mark group delivery or live steering as verified

#### Scenario: Recheck after a change

- **WHEN** an operator rechecks after enabling private topics or repairing a group setting
- **THEN** the current results replace obsolete warnings without sending a test prompt, changing Telegram settings or widening access

### Requirement: Detect identities before granting access

Operators SHALL be able to enter a user, group or topic ID manually or choose **Detect from Telegram**. A short-lived code MUST identify the intended bot and kind of target. Show the observed identity and scope for operator confirmation. Detection alone MUST never grant access, activate ordinary processing or create agent history.

#### Scenario: Detect a group topic

- **WHEN** an operator requests topic detection and a participant sends `/connect@this_bot CODE` in Engineering's Builds topic
- **THEN** the dashboard shows the group and topic names when available and both numeric IDs
- **AND** only an explicit operator confirmation can apply the detected topic, with no automatic grant to the entire group or sender

#### Scenario: Detect an unlisted private user

- **WHEN** a user sends the matching private `/connect CODE` before having chat access
- **THEN** the operator can review that sender's ID and available display identity
- **AND** cancellation or expiry leaves the existing rules intact and the user cannot prompt the agent through detection

### Requirement: Grant private access independently

Private chats SHALL require an enabled bot, enabled private chats and a sender in the bot's **Allowed users** list. The list MUST support one or more users. An empty list grants nobody access. Private messages from these users require no mention. Group membership and private access MUST confer no rights on each other.

#### Scenario: Use different audiences

- **WHEN** Anna and Boris have private access and only Chris has access to a selected group
- **THEN** Anna and Boris can each use private chats, including separate topics, but cannot invoke the bot in that group
- **AND** Chris can invoke it under the group's rules and gets no private access

### Requirement: Select groups and topics explicitly

Each enabled bot SHALL accept group requests only in its **Allowed chats**. A group rule MUST cover either all topics or selected topics, including an explicit General option. A group without topics uses its group rule. An empty topic selection grants no access. Each topic can inherit or replace individual group settings. A denial under the effective rule MUST end evaluation.

#### Scenario: Admit only one topic

- **WHEN** Engineering permits only Builds
- **THEN** even an allowed sender mentioning the bot in General, another topic or another group gets no response
- **AND** creating another topic does not grant access

#### Scenario: Narrow one topic within an open group

- **WHEN** a group allows everyone in all topics and Production overrides the audience with Anna alone
- **THEN** Boris cannot invoke the bot in Production even by mentioning it
- **AND** Boris retains the group defaults elsewhere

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

Private chats SHALL use the bot's default agent. A group can override the bot's agent and a topic can override the group's effective agent. Inherited settings MUST follow parent edits. An unavailable explicit target MUST block that route without trying a broader rule or another agent.

#### Scenario: Share a bot across teams

- **WHEN** the default is Developer, Infrastructure selects DevOps and its Reviews topic selects Reviewer
- **THEN** a private chat reaches Developer, ordinary Infrastructure topics reach DevOps and Reviews reaches Reviewer
- **AND** losing Reviewer leaves Reviews unavailable while other routes still work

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

Operators SHALL set **While agent is busy** to Queue or Steer at bot level, with overrides for private chats, groups and individual group topics. Queue MUST retain accepted follow-ups in arrival order for separate turns. Steer MUST offer qualifying input to the current running turn. Other admitted messages MUST queue. The default is Steer with any accepted private follow-up eligible.

#### Scenario: Override the bot in one topic

- **WHEN** a bot defaults to Steer, Engineering sets Queue and Builds overrides it with Steer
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

**Who can approve in Telegram** SHALL govern tool decisions and fresh-context choices at bot, private, group and topic levels. Choose **Everyone with access** (default), **Request author only**, **Selected users** or **Nobody**. Telegram reviewers MUST have current conversation access and receive all offered options, including persistent grants and refusals. The dashboard and management API MUST retain all choices regardless of Telegram policy.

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
