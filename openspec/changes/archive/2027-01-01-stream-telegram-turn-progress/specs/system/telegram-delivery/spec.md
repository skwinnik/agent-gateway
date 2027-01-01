# Spec Delta

## MODIFIED Requirements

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

## ADDED Requirements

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
