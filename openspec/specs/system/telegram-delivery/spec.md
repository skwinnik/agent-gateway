# system/telegram-delivery Specification

## Purpose

Deliver Telegram requests and decisions to the correct live conversation and return its results without duplicating agent work or crossing chat boundaries.

## Requirements

### Requirement: Receive updates independently per bot

The gateway SHALL use one shared outbound HTTPS long poller per bot for ordinary traffic only while at least one connection is enabled. Conflicting webhooks or pollers MUST produce a visible conflict without taking over another consumer. Disabling or removing a connection, removing a bot or rotating its token MUST prevent stale results from admitting affected work. A failure on one bot MUST leave other bots and Web chats available.

#### Scenario: Start and stop polling with the connections

- **WHEN** a bot is registered and its first connection is saved but left disabled
- **THEN** neither registration nor saving the connection starts ordinary polling
- **AND** enabling the first connection starts polling automatically and enabling another shares the same reader
- **AND** disabling or disconnecting one connection keeps polling for any remaining enabled connections
- **AND** disabling or disconnecting the last enabled connection stops ordinary polling without resetting the cursor or receipts

#### Scenario: Resume after an idle period

- **WHEN** an enabled connection receives a batch containing messages sent before its most recent activation
- **THEN** those earlier messages cannot start work, run commands or produce replies
- **AND** eligible messages sent after activation are handled once, including after a restart

#### Scenario: Another consumer owns a bot

- **WHEN** a configured bot has a webhook or Telegram reports a polling conflict
- **THEN** the gateway reports a safe diagnostic for that bot, leaves the webhook intact and continues independent connections

#### Scenario: Replace a token during polling

- **WHEN** a request using old credentials completes after a replacement commits
- **THEN** it cannot advance the current reader's position, execute work or send replies through the old credentials

#### Scenario: Consume one update for several connected agents

- **WHEN** a bot serves three agents including an explicit exception to All topics
- **THEN** the bot consumes the update once and uses one polling position and one deduplication history across all connections
- **AND** changing one connection cannot reset the position or replay earlier updates

### Requirement: Identify direct messages, topics and senders

The gateway SHALL process new human text messages from private chats, groups and supergroups under `domain/telegram-gateway`. It MUST use numeric bot, sender and chat identities and the actual forum topic, distinguishing ordinary reply chains from topics. Unidentifiable senders, messages sent on behalf of chats, bots, channel posts, edits, service events and unrelated update types MUST NOT start, queue or steer work.

#### Scenario: Separate General from a named topic

- **WHEN** Telegram delivers an ordinary reply chain in General and a topic message with a forum thread ID
- **THEN** ordinary replies stay in General and the named topic uses its own ID
- **AND** an ambiguous topic cannot match a restricted named topic, and an ordinary reply cannot create a new conversation

#### Scenario: Use the actual sender

- **WHEN** an unlisted sender forwards a permitted user's message, copies a display name or posts as an anonymous administrator
- **THEN** the gateway never grants the original or impersonated user's rights
- **AND** no quoted or replied-to history is imported as agent input

### Requirement: Resolve addresses and reply targets precisely

Address detection SHALL match Telegram mention and command entities against this bot's active usernames case-insensitively and identify direct replies by the replied-to bot's numeric ID. Only a direct reply to the active turn's initiating message in the same bot, chat and topic MUST match the original-request trigger. Non-reserved commands addressed to this bot follow the normal text policy. Free text MUST NOT resolve a decision.

#### Scenario: Avoid accidental triggers

- **WHEN** a message contains emoji followed by an exact mention, a similar username, a code example or a command aimed at another bot
- **THEN** only the exact Telegram mention of this bot counts as a mention
- **AND** a command such as `/check@this_bot` counts as addressed but is distinct from a standalone mention for steering

#### Scenario: Reply to an earlier turn

- **WHEN** a participant replies to a previous request or to a correction rather than the current initiating message
- **THEN** the original-request trigger does not match even when the sender is the current author

#### Scenario: Admit a reply only for the current request

- **WHEN** Mentions and replies is active and the bot receives a direct untagged reply to the current initiating message
- **THEN** it applies the active-request exception in `domain/telegram-gateway` before dropping the reply as unaddressed
- **AND** a matched reply stores its target turn for delivery, while an ineligible reply has no effect

### Requirement: Handle setup commands without granting agent access

The receiving bot SHALL match `/connect CODE` from the actual private user or `/connect@bot CODE` in the actual group or topic to a live directory or connection challenge in `system/telegram-management-api`. With no enabled connections or manager role, even before the first agent exists, the bot MUST poll only while a challenge awaits a match. Setup traffic MUST stay separate from prompts, conversation admission, reactions and decision callbacks.

#### Scenario: Collect a directory candidate without a connection

- **WHEN** an operator starts directory discovery on an idle bot with no connections and a private user sends the matching command
- **THEN** the bot accepts the actual sender as a candidate, leaves the directory unchanged until confirmation and stays idle for ordinary work
- **AND** ordinary messages, reactions and decision callbacks cannot create entries or conversations
- **AND** polling stops when the last waiting challenge matches, expires or is cancelled unless ordinary or manager polling is needed

#### Scenario: Keep topic discovery within the selected group

- **WHEN** an operator requests a topic for Engineering and the bot receives the code in Support, in a non-forum chat or on an ordinary reply chain outside the intended forum
- **THEN** none consumes the challenge or creates a candidate, even if a thread number matches
- **AND** a subsequent valid command in Engineering identifies its actual forum topic, including General, and cannot select All topics

#### Scenario: Share a reader across both discovery flows

- **WHEN** a bot serving an enabled connection has both a directory challenge and a connection challenge waiting
- **THEN** each command matches only its own challenge and never reaches the agent, even from a sender with access
- **AND** repeated delivery cannot replace a match or duplicate a save, and ordinary traffic continues on the same reader

#### Scenario: Detect a location with no existing access

- **WHEN** an operator requests topic discovery on a saved connection while all connections are disabled and a user sends a valid command from an unlisted topic
- **THEN** only that topic becomes a candidate and all connections remain disabled
- **AND** an ordinary message, another bot's code, a mismatched kind or expired code cannot create a candidate or grant access
- **AND** polling stops when the last waiting challenge matches, expires or is cancelled unless a connection or management has been enabled

#### Scenario: Detect a location while another connection is active

- **WHEN** Developer is enabled and an operator starts discovery on disabled DevOps
- **THEN** the shared reader continues to serve Developer and matches only the issued challenge for DevOps
- **AND** ending discovery leaves Developer running and DevOps disabled

### Requirement: Receive management events independently of agent traffic

An explicitly configured manager SHALL receive `managed_bot` updates through the same outbound reader, cursor and receipt history as discovery and ordinary traffic. Manager polling alone MUST NOT enable ordinary processing. Management events and `managed_bot_created` service messages MUST stay out of agent input, decisions, reactions, directory discovery and conversation history.

#### Scenario: Listen on an otherwise idle manager

- **WHEN** a manager with no enabled connections or discovery requests is ready
- **THEN** it continues listening for managed bot events while its ordinary account status remains idle
- **AND** ordinary messages and callbacks cannot start work or disclose agents
- **AND** disabling the role stops the reader if no other reason to poll remains

#### Scenario: Share the reader with existing traffic

- **WHEN** a manager serving Developer also has a directory challenge and a creation request
- **THEN** a valid prompt, discovery command and managed bot update each reach only their own handler on the single reader
- **AND** disabling Developer or completing discovery leaves manager polling in place
- **AND** disabling management alone leaves any still-authorized traffic on the same account's cursor

#### Scenario: Lose the reader

- **WHEN** another consumer conflicts with the manager, its token fails or the gateway restarts
- **THEN** management readiness reflects the interruption and no other consumer is displaced
- **AND** recovery resumes from committed progress and rejects results from obsolete readers
- **AND** unrelated bots and registered children using valid independent credentials remain usable

### Requirement: Treat a managed bot update as an observation

Only an event received through the selected manager with a valid human user and bot identity SHALL supply a candidate for a live request in `system/telegram-management-api`. Match the requested username case-insensitively and retain the actual numeric identities. A matching name, event order or service message alone MUST NOT authorize registration. Handling and receipt MUST survive redelivery together.

#### Scenario: Avoid unintended registrations

- **WHEN** an event arrives for a different manager, a different username, an expired request or a bot with no request
- **THEN** it cannot populate that request, acquire a token for registration or create a bot
- **AND** a later valid match still requires explicit confirmation, even when only one request is open

#### Scenario: Receive a duplicate or conflicting observation

- **WHEN** Telegram repeats a matching event after restart or sends a service message for the same bot
- **THEN** the gateway exposes at most one candidate and performs no additional action
- **AND** a conflicting bot or creator for a pending match invalidates it instead of substituting a new candidate
- **AND** cancellation, expiry, a changed manager revision or removal during a poll prevents stale results from reviving a request

### Requirement: Isolate events about registered bots

An update for a registered bot MUST NOT create another registration, replace credentials, grant access or trigger revocation. A changed reported user ID on the stored manager relationship SHALL require operator review before that bot can resume agent work. The gateway MUST NOT assume that an unchanged reported user proves ownership or that Telegram identifies the cause of an update.

#### Scenario: Receive an event after rotation

- **WHEN** the manager observes a known bot with the same reported user after a rotation
- **THEN** the event cannot cause another rotation or revision change, reset polling or interrupt a working conversation
- **AND** a separate rejection of the bot's own credential can trigger automatic synchronization without giving the reported user any rights

#### Scenario: Observe a different user for a linked bot

- **WHEN** an event from its own manager reports a different user ID for a registered bot
- **THEN** the gateway displays a warning, records the observed ID, advances that bot's revision and disables its enabled connections using the existing pause rules
- **AND** reservations and history remain, pending work and approvals cannot proceed, and the new user receives no grants
- **AND** only an explicit enable at a current revision can resume a connection after review, and events from a different manager cannot pause the bot

### Requirement: Dispatch Telegram commands locally

The bot SHALL recognize the four conversation commands in `domain/telegram-gateway` as leading Telegram command entities, either bare or qualified with this bot's username. Check current location and user access before handling them independently of text response mode. Commands addressed to other bots, forwarded controls and stale actions MUST NOT execute. Repeated delivery MUST NOT repeat a command's effects.

#### Scenario: Inspect without opening a session

- **WHEN** an authorized participant sends `/status@this_bot` or `/queue` in an empty topic
- **THEN** the bot reports idle or empty in that topic without creating a conversation or calling the agent
- **AND** a command for a different bot cannot start work even in All messages mode

#### Scenario: Reset without transferring work

- **WHEN** `/new` succeeds in an idle conversation and Telegram redelivers the update after another request starts
- **THEN** the old mapping stays retired, history is intact and the duplicate cannot retire the new conversation

### Requirement: Reflect committed outcomes with Telegram reactions

For each disposition in `domain/telegram-gateway` the bot SHALL target the corresponding original chat and message, replacing its prior reaction as the disposition changes. A delayed or failed reaction MUST NOT change admission, replay execution, reorder queued work or report an unconfirmed injection as successful.

#### Scenario: Lose a reaction acknowledgement

- **WHEN** a queued message starts before its waiting indicator completes
- **THEN** the latest desired marker is 👀 and a stale queued update cannot overwrite it
- **AND** if the chat rejects reactions, work continues and the bot's commands remain usable

### Requirement: Deduplicate and revalidate before execution

Each bot update SHALL have at most one durable disposition across delivery retries, restarts and route edits. Confirm receipt only after durable handling. Recheck the original connection, access, routing and environment before dispatching delayed work or accepting a decision. A denied update MUST retain no message content. Revocation MUST prevent new work and queued or pending actions from using obsolete authority.

#### Scenario: Crash after admission

- **WHEN** Telegram repeats an update after the gateway committed a start, queue entry, steering attempt or decision but before confirming receipt
- **THEN** no second action occurs, including after a change of target agent
- **AND** another bot receiving the same update number remains independent

#### Scenario: Remove access while waiting

- **WHEN** a waiting user's access is revoked or the route is disabled before dispatch
- **THEN** the pending input cannot execute or move to a new agent
- **AND** unrelated eligible requests retain their relative order

#### Scenario: Recheck the originating group during private review

- **WHEN** Anna follows a protected review link for a DevOps group topic while her private messages go to Developer
- **THEN** current membership and review rights in the originating DevOps topic determine her eligibility
- **AND** neither the review nor its contents enter Developer's conversation or grant any private access

#### Scenario: Revoke a sender on one connection

- **WHEN** Anna loses access on one connection while requests on two connections wait
- **THEN** her revoked input cannot be promoted, resumed or used to steer and she cannot act on revoked decisions
- **AND** independently eligible work and review on the other connection remain usable

### Requirement: Keep the route bound to its conversation

The first admitted request SHALL establish a Telegram conversation with the selected connection and a snapshot of the agent's environment. Losing the assignment, changing the owner or permanently locking the environment MUST preserve history, retire the previous mapping and invalidate its pending work. A later eligible message for a valid new target MUST start fresh. A token rotation for the same bot or a change to busy preferences alone MUST preserve context.

#### Scenario: Change one topic's agent

- **WHEN** Reviews moves to Reviewer while Builds continues to inherit Developer
- **THEN** Reviews cannot reuse the previous session or transfer its queue, decisions or prior transcript
- **AND** Builds resumes its existing conversation even after gateway restart

#### Scenario: Pause one connection and resume safely

- **WHEN** an operator disables DevOps during a turn with queued input and a pending decision
- **THEN** the gateway blocks new work, requests cancellation, discards pending input, invalidates the decision and suppresses unsent replies on that connection
- **AND** the reserved topics cannot reach another agent and other connections keep working
- **AND** enabling DevOps again can resume eligible history without replaying disabled traffic or abandoned work

#### Scenario: Disconnect and reconnect the same agent

- **WHEN** an operator disconnects an agent and later connects the same agent again
- **THEN** its prior mappings stay retired and the new connection cannot reuse their queues, handles, sessions or grants
- **AND** the original transcripts and delivery outcomes remain inspectable in Chats

#### Scenario: Remove a topic exception during delivery

- **WHEN** a topic moves to the All topics agent with old commands, reactions, review prompts or answers still pending
- **THEN** no stale operation can post content or affect work on the replacement route
- **AND** the next eligible request starts a fresh conversation when the owner changed, even if the same sender has access to both

### Requirement: Deliver results to the originating location

The gateway SHALL deliver committed replies and tool progress as work proceeds through the originating bot in the exact source chat and topic, in order, within Telegram's text limits. A correction belongs to its active turn. A queued request gets its own answer. Delivery failures MUST be observable separately from execution. No fallback destination or repeated agent execution is allowed.

#### Scenario: A long response or unavailable topic

- **WHEN** an answer needs several Telegram messages
- **THEN** the parts preserve content and order in the originating topic
- **AND** if the topic disappears the gateway reports failed delivery without posting in General, another topic or a private chat

#### Scenario: An outcome cannot be confirmed

- **WHEN** the agent reports an uncertain result or a Telegram submission loses its acknowledgement
- **THEN** the operator sees which operation is uncertain and no possibly completed operation is automatically repeated
- **AND** safe failures and empty results are distinguished from successful text replies without disclosing raw diagnostics

#### Scenario: Preserve the request across several messages

- **WHEN** a participant corrects an active request and another request waits
- **THEN** the bot keeps the active output tied to the initiating message, including any parts after the correction
- **AND** the bot never echoes a correction as assistant text or uses the preceding turn's messages for the next request

#### Scenario: Finish after partial delivery

- **WHEN** a turn reaches a limit, stops, fails or becomes uncertain after publishing partial text
- **THEN** delivered text remains visible and the bot reports the applicable safe outcome once while the route remains authorized
- **AND** a normal completion without any nonblank assistant text retains the empty-result notice even when tools ran

### Requirement: Preserve the order and identity of live output

For the presentation in `domain/telegram-gateway`, the gateway MUST deliver only committed progress. It SHALL preserve the order of first appearance and update the matching reply or tool call across subsequent events. It MAY combine rapid updates to the same message but MUST preserve distinct replies, intervening tool activity and the latest committed content at completion.

#### Scenario: Receive text without message identifiers

- **WHEN** the agent sends two consecutive anonymous text chunks, starts a tool and sends more anonymous text
- **THEN** the first chunks form one reply, followed by the tool message and a new reply
- **AND** a status change for a known call alone cannot split the new reply

#### Scenario: Progress arrives during a send

- **WHEN** a reply grows or a tool changes status before Telegram acknowledges the original send
- **THEN** the bot waits for the destination message identity and applies the latest outstanding content to that message
- **AND** an earlier acknowledgement cannot discard newer output, create a second copy or overwrite a later status

#### Scenario: Exceed the limit during an update

- **WHEN** growing text or a series of calls exceeds Telegram's message limit
- **THEN** the bot continues the same reply or series in ordered parts without breaking a Unicode character or a tool line
- **AND** updates keep each existing line in its original part and leave unrelated messages intact

### Requirement: Recover sends and edits without replay

The gateway SHALL recheck the original route, connection and requester's access before each send, edit and retry. Edits MUST target only an acknowledged message of the same bot, chat, topic, request and output part. A delivery problem MUST remain observable under `system/telegram-management-api` without changing the execution outcome or replaying a possibly completed operation.

#### Scenario: Restart during delivery

- **WHEN** the gateway restarts with a confirmed message, an interrupted operation and pending progress
- **THEN** it retains confirmed message identities and records the interrupted operation as unknown
- **AND** it neither resends that operation nor guesses an edit target or posts a replacement for an unconfirmed message
- **AND** it resumes eligible independent pending output without repeating agent work

#### Scenario: Receive a rate limit

- **WHEN** Telegram explicitly rate limits a send or edit and more content arrives
- **THEN** the gateway respects the retry delay and delivers the latest eligible version in order without replaying intermediate versions

#### Scenario: Lose access while an edit waits

- **WHEN** a connection is disabled, a topic is reassigned or the original sender loses access
- **THEN** pending progress and edits for that request are suppressed, even if access returns later
- **AND** an old acknowledgement cannot authorize new output on the replacement route

### Requirement: Refresh typing only in the active location

For active work defined in `domain/telegram-gateway`, the bot SHALL request `typing` in the originating chat and actual topic at start, periodically before the indicator expires and again after posting a message there. These signals MUST be temporary, subject to current authorization and independent of durable delivery.

#### Scenario: Keep a topic active across a message

- **WHEN** work in a named topic continues past one typing interval and the bot sends an intermediate message
- **THEN** the bot refreshes typing during the interval and renews it after the send while the same work remains active
- **AND** no signal goes to General, another topic or a reviewer's private chat

#### Scenario: Stop obsolete signals

- **WHEN** work stops, eligibility changes or the reader shuts down with a refresh pending
- **THEN** no further refresh from that work is dispatched and a restart cannot replay a saved typing action

#### Scenario: Telegram delays or rejects typing

- **WHEN** a typing request stalls, fails or receives a retry delay
- **THEN** the signal cannot delay or repeat a reply, decision or agent action, or create a history message or delivery receipt
- **AND** future signals respect the delay and existing credential rejection handling still applies

### Requirement: Validate interactive decisions at the time of use

For every pending permission (including Gateway MCP reviews) and fresh-context choice the gateway SHALL offer eligible users a Telegram review and the operator a simultaneous Chats review. Each action MUST bind to the originating bot, location, user authority, active turn, specific pending decision, valid option and expiry. The gateway MUST verify the current actor, reject stale or unrelated actions and share the single winning decision with `system/turn-api`.

#### Scenario: Disable Telegram review during a pending decision

- **WHEN** the effective setting changes to **Nobody** while a permission or fresh-context choice is pending
- **THEN** Telegram offers no further review actions and previously issued buttons and links cannot resolve that choice
- **AND** the pending choice remains actionable through the dashboard and management API until resolved, cancelled or expired

#### Scenario: Inspect before granting access

- **WHEN** an authorized participant reviews a tool request in Telegram
- **THEN** they can inspect the complete safe operation, command, paths and offered scopes before explicitly selecting an option
- **AND** every offered option is available to the same eligible reviewer, including persistent allowance and refusal
- **AND** group members without decision rights cannot retrieve protected review details or submit a choice through the shared prompt

#### Scenario: Replace lost context

- **WHEN** an eligible participant reviews a fresh-context choice in Telegram
- **THEN** the review identifies the pending message and explains that a fresh session uses it with any original chat instructions and no earlier history
- **AND** the explanation is the same with or without instructions and reveals neither their contents nor their mode
- **AND** confirmation sends the pending message once under `system/acp-sessions` without injecting earlier history, grants or waiting corrections
- **AND** declining or timing out never starts the replacement

#### Scenario: Compete with the operator

- **WHEN** a Telegram participant and a management client answer the same request concurrently
- **THEN** at most one valid choice takes effect and both surfaces show the resolution or that the choice is no longer available
- **AND** an expired, copied, forged, revoked or repeated action cannot grant access, including after restart or Stop

#### Scenario: Review an MCP call from a group

- **WHEN** an Ask tool is requested for a group or topic
- **THEN** only an eligible reviewer opening the protected private review can see the server, tool and safe arguments in Telegram and choose one of the one-time options from `system/turn-api`
- **AND** ordinary tool progress in the source chat retains only action type and status, without arguments or results
- **AND** loss of review rights prevents that participant from acting and revoking the tool invalidates pending buttons and links for everyone

### Requirement: Resolve one connection for each operation

The gateway SHALL apply the ownership rules in `domain/telegram-gateway` consistently to messages, local conversation commands, queues, steering, reviews and delivery. A disabled or missing target MUST NOT release an assignment. Discovery and protected review actions MUST retain their original scope. Delivery to an unverified replacement is forbidden.

#### Scenario: Deny an exception without consulting the wider audience

- **WHEN** a sender allowed by All topics lacks access to a more specific assignment and sends a mention, a reply to the active request or a conversation command
- **THEN** the update starts no work, creates no history, reveals no state and receives no acknowledgement
- **AND** an eligible sender encountering an offline target receives only the existing unavailability behavior under `system/turn-api`

#### Scenario: Use the actual Telegram location

- **WHEN** the same topic number occurs in two groups and a private thread
- **THEN** each group resolves the number within that bot and group and the private thread uses its user's assignment
- **AND** the histories, queues and author checks remain separate

### Requirement: Upgrade saved policies without changing access

Before accepting Telegram work the gateway SHALL convert existing bot policies to independent connections with equivalent effective targets, audiences, response rules, busy behavior, steering and decision rights. The upgrade MUST be atomic and repeatable without duplicating grants, resetting polling, losing history or replaying operations. A failed conversion MUST leave the original data intact and prevent use of partially converted rules.

#### Scenario: Split a group across agents

- **WHEN** a legacy bot uses Developer for private chats, DevOps for All topics in Team and Reviewer for Reviews with an inherited group audience and an explicit denial of approvals
- **THEN** all three assignments retain their previous permissions, including the inherited audience and denial in Reviews
- **AND** later DevOps edits cannot change Reviewer permissions or grant Reviewer access to other topics

#### Scenario: Preserve effective activation on upgrade

- **WHEN** an installation upgrades saved settings that include a bot-wide switch
- **THEN** connections created from a single bot policy inherit the former bot's enabled state
- **AND** a previously configured connection is enabled exactly when both it and its bot were enabled
- **AND** no previously paused route starts processing messages, and all saved assignments remain reserved

#### Scenario: Keep restrictive and unavailable assignments

- **WHEN** saved settings include disabled private users, selected topics only, an empty audience, a General exception or an unavailable explicit agent
- **THEN** none of those restrictions is lost, no new topic becomes eligible and no unavailable target falls through to a broader assignment

#### Scenario: Restart twice after conversion

- **WHEN** the gateway reopens the converted database with unchanged owners and environments
- **THEN** bot IDs, credentials, connection activation times, polling progress, receipts, eligible mappings, conversation IDs and history remain intact
- **AND** existing eligible queued work and decisions remain bound to their original conversation under normal restart rules
- **AND** a second restart creates no extra connection or execution

### Requirement: Synchronize a rejected managed credential

When Telegram returns 401 for a linked bot's stored token during reader startup, polling or outbound delivery, the gateway SHALL automatically fetch the current credential through the ready immediate manager. Synchronization MUST use `getManagedBotToken` without revocation and meet **Verify and protect bot credentials** in `system/telegram-management-api`. It MUST run independently of explicit rotation.

#### Scenario: Resume after an external token change

- **WHEN** Telegram rejects the saved token during startup verification, webhook inspection or long polling and the manager supplies a valid current token for the same bot
- **THEN** the gateway installs that token once, advances the child's revision and resumes the shared reader while demand remains
- **AND** polling position, receipts, activation times, assignments, eligible history and enabled states survive
- **AND** a bot serving only management or discovery stays idle for ordinary work and no paused connection or pending review is cleared

#### Scenario: Learn of rejection while delivering a reply

- **WHEN** an outgoing request with the current saved credential receives 401 while the poller also reports a rejection
- **THEN** the gateway coalesces the failures into one synchronization attempt for that credential
- **AND** it preserves delivery outcomes without replaying messages, decisions, reactions or agent work as part of synchronization

#### Scenario: Distinguish an authentication failure

- **WHEN** a request times out, is rate limited, reports a conflict or fails without a confirmed 401 for the active saved credential
- **THEN** that failure cannot initiate synchronization or revocation
- **AND** neither a standalone bot's failure, a readiness probe, candidate verification nor a manager event starts this process

#### Scenario: Wait for an unavailable manager

- **WHEN** the affected child needs a credential but the immediate manager is off, starting or unavailable
- **THEN** the gateway reports a safe diagnostic and leaves other accounts and access settings unchanged
- **AND** once the manager is ready, the gateway can resume synchronization automatically if the same need and link remain
- **AND** transient failures respect backoff and Telegram retry delays without a continuous lookup loop

#### Scenario: Reject an unusable or stale result

- **WHEN** the manager returns the rejected value, the identity differs, verification or storage fails, or authority changes before installation
- **THEN** synchronization cannot install that result, clear a review, expose a token or cause another immediate lookup of the rejected credential
- **AND** the gateway discards stale failures and completions after replacement, removal, lost demand or a changed relationship
- **AND** a concurrent successful rotation wins over attempts to synchronize the superseded credential
