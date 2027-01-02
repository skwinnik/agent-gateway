# Spec Delta

## MODIFIED Requirements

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

## ADDED Requirements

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
