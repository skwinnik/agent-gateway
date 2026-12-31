# system/telegram-delivery Specification

## Purpose

Deliver Telegram requests and decisions to the correct live conversation and return its results without duplicating agent work or crossing chat boundaries.

## Requirements

### Requirement: Receive updates independently per bot

The gateway SHALL use outbound HTTPS long polling for each enabled bot. Conflicting webhooks or pollers MUST produce a visible conflict without taking over another consumer. Disabling, removing or replacing credentials MUST prevent stale poll results from admitting work. A failure on one connection MUST leave other bots and Web chats available.

#### Scenario: Another consumer owns a bot

- **WHEN** a configured bot has a webhook or Telegram reports a polling conflict
- **THEN** the gateway reports a safe diagnostic for that bot, leaves the webhook intact and continues independent connections

#### Scenario: Replace a token during polling

- **WHEN** a request using old credentials completes after a replacement commits
- **THEN** it cannot advance the current reader's position, execute work or send replies through the old credentials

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

The receiving bot SHALL match `/connect CODE` from the actual private user or `/connect@bot CODE` in the actual group or topic to a live challenge in `system/telegram-management-api`. A disabled bot may receive discovery traffic during an explicit setup session only. Setup traffic MUST stay separate from prompts, conversation admission, reactions and decision callbacks.

#### Scenario: Detect a location with no existing access

- **WHEN** an operator requests topic discovery on a disabled bot and a user sends a valid command from an unlisted topic
- **THEN** only that topic becomes a candidate and the bot remains disabled for agent messages
- **AND** an ordinary message, another bot's code, a mismatched kind or expired code cannot create a candidate or grant access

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

Each bot update SHALL have at most one durable disposition across delivery retries, restarts and route edits. Confirm receipt only after durable handling. Recheck access, routing and the original binding before dispatching delayed work or accepting a decision. A denied update MUST retain no message content. Revocation MUST prevent new work and queued or pending actions from using obsolete authority.

#### Scenario: Crash after admission

- **WHEN** Telegram repeats an update after the gateway committed a start, queue entry, steering attempt or decision but before confirming receipt
- **THEN** no second action occurs, including after a change of target agent
- **AND** another bot receiving the same update number remains independent

#### Scenario: Remove access while waiting

- **WHEN** a waiting user's access is revoked or the route is disabled before dispatch
- **THEN** the pending input cannot execute or move to a new agent
- **AND** unrelated eligible requests retain their relative order

### Requirement: Keep the route bound to its conversation

The first admitted request SHALL establish a Telegram conversation with the agent's current environment snapshot. A change of agent or permanent environment lock MUST preserve history, retire the previous mapping and invalidate pending work on that mapping. A later eligible message for a valid new target MUST start fresh. A token rotation for the same bot or a change to busy preferences alone MUST preserve context.

#### Scenario: Change one topic's agent

- **WHEN** Reviews moves to Reviewer while Builds continues to inherit Developer
- **THEN** Reviews cannot reuse the previous session or transfer its queue, decisions or prior transcript
- **AND** Builds resumes its existing conversation even after gateway restart

### Requirement: Deliver results to the originating location

The gateway SHALL send the committed assistant answer through the originating bot in the exact source chat and topic, in order, within Telegram's text limits. A correction belongs to its active answer. A queued request gets its own answer. Delivery failures MUST be observable separately from execution. No fallback destination or repeated agent execution is allowed.

#### Scenario: A long response or unavailable topic

- **WHEN** an answer needs several Telegram messages
- **THEN** the parts preserve content and order in the originating topic
- **AND** if the topic disappears the gateway reports failed delivery without posting in General, another topic or a private chat

#### Scenario: An outcome cannot be confirmed

- **WHEN** the agent reports an uncertain result or a Telegram submission loses its acknowledgement
- **THEN** the operator sees which operation is uncertain and no possibly completed operation is automatically repeated
- **AND** safe failures and empty results are distinguished from successful text replies without disclosing raw diagnostics

### Requirement: Validate interactive decisions at the time of use

For every pending permission and fresh-context choice the gateway SHALL offer eligible users a Telegram review and the operator a simultaneous Chats review. Each action MUST bind to the originating bot, location, user authority, active turn, specific pending decision, valid option and expiry. The gateway MUST verify the current actor, reject stale or unrelated actions and share the single winning decision with `system/turn-api`.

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

- **WHEN** an eligible participant chooses to start fresh after seeing that only the pending message will be sent
- **THEN** the pending message is used once and no earlier history, grants or waiting corrections are injected into that replacement
- **AND** declining or timing out never starts the replacement

#### Scenario: Compete with the operator

- **WHEN** a Telegram participant and a management client answer the same request concurrently
- **THEN** at most one valid choice takes effect and both surfaces show the resolution or that the choice is no longer available
- **AND** an expired, copied, forged, revoked or repeated action cannot grant access, including after restart or Stop
