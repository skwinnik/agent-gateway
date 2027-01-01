# Spec Delta

## MODIFIED Requirements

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

## ADDED Requirements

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
- **AND** if the bot's own credential is rejected, the operator can recover it through the API without giving the reported user any rights

#### Scenario: Observe a different user for a linked bot

- **WHEN** an event from its own manager reports a different user ID for a registered bot
- **THEN** the gateway displays a warning, records the observed ID, advances that bot's revision and disables its enabled connections using the existing pause rules
- **AND** reservations and history remain, pending work and approvals cannot proceed, and the new user receives no grants
- **AND** only an explicit enable at a current revision can resume a connection after review, and events from a different manager cannot pause the bot
