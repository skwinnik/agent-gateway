# Spec Delta

## MODIFIED Requirements

### Requirement: Queue follow-up messages

The gateway SHALL persist each conversation's waiting messages in order, identify them by request ID and expose them in turn lists and conversation events. After a successful completion it MUST admit only the first eligible waiting message, recheck source and live turn access and remove it atomically with admission. Stop, failure and uncertain outcomes MUST pause automatic dispatch. A permanent conversation lock MUST discard waiting messages.

#### Scenario: Queue follow-ups and leave the chat

- **WHEN** the operator posts two messages to `/queue` during a live turn and closes the dashboard
- **THEN** the gateway sends each once, in order, as the preceding turn completes normally

#### Scenario: Review the queue after stopping

- **WHEN** the operator stops a turn with waiting messages
- **THEN** the operator can delete a waiting request or explicitly resume from the current first request
- **AND** a stale resume request cannot start a removed message or its successor

#### Scenario: Resume with a new Telegram author

- **WHEN** a Telegram turn completes normally while a second user's request waits
- **THEN** the gateway checks that user's current rights and the original route before starting a turn owned by that request
- **AND** an ineligible request is discarded without transferring its text to another author, agent or topic

## ADDED Requirements

### Requirement: Separate external input from management controls

Only an admitted Telegram update under `system/telegram-delivery` SHALL create a conversation with `source: "telegram"` or add new Telegram input. Its Web `canSend` MUST be false. Management clients MUST retain the existing Web-only submission contract. Telegram admission MUST enforce the same agent availability, original environment, execution support, permanent lock and one-outstanding-turn constraints as live Web admission.

#### Scenario: Attempt to bypass a route

- **WHEN** a client tries to choose Telegram during conversation creation or supplies Telegram sender or routing fields in a Web turn
- **THEN** the gateway returns 400 `invalid_request`
- **AND** valid message, turn and enqueue submissions against an existing Telegram chat return 409 `source_read_only` without dispatch, including retries with known IDs

#### Scenario: Agent offline

- **WHEN** an authorized first message arrives for a disconnected or execution-incompatible agent
- **THEN** the bot reports unavailability without running a simulation, creating a permanently locked history or starting the request automatically on reconnection

### Requirement: Account for each steering input once

An accepted correction SHALL retain its own request identity, sender and text linked to the active turn. A confirmed injection MUST appear once in history in addition to the initiating message. The original turn ID, initiating user message ID, owner, queue order and outstanding decisions MUST remain intact. A definite fallback MUST enter normal admission once. Uncertain delivery MUST remain visible without automatic retry.

#### Scenario: Steer while another request waits

- **WHEN** Anna successfully steers her running task after Boris has queued a message
- **THEN** her correction appears as another user message on her current turn and the current answer can continue
- **AND** Boris remains first in the queue, with no second turn for the correction

#### Scenario: Busy without an injectable prompt

- **WHEN** an otherwise qualifying follow-up arrives during preparation, a decision wait, reconnection or cancellation
- **THEN** it waits under the existing queue rules without resolving a choice, starting another prompt or implicitly resuming a paused queue

#### Scenario: The original turn finishes during delivery

- **WHEN** a steering attempt loses its target before delivery and non-consumption is confirmed
- **THEN** the input retains its original arrival position for normal dispatch and cannot steer the next user's turn
- **AND** an ambiguous result cannot create a second prompt

### Requirement: Share pending decisions and controls across authorized surfaces

Operators SHALL use the existing scoped permission, continue, cancel, queue removal and resume operations for Telegram work with their existing success and conflict semantics. Telegram answers MUST use the same pending permission or fresh-context choice. Before execution or approval the gateway MUST recheck decision validity, route, binding and owner. Only one valid answer per choice can be claimed, even when delivery is uncertain.

#### Scenario: Answer through competing clients

- **WHEN** an operator selects a permission option or confirms fresh context before a Telegram participant acts
- **THEN** the management request returns 202 and the late action cannot trigger another command
- **AND** if Telegram wins first a later management answer returns 409 `permission_conflict` or `turn_conflict` as applicable

#### Scenario: Stop or lose access

- **WHEN** an operator stops a turn or the originating route becomes invalid
- **THEN** pending decisions become unusable before cancellation is requested and the actual or uncertain result remains visible
- **AND** neither a stale queue resume nor an old Telegram action can restart the work

#### Scenario: Stop the exact turn from Telegram

- **WHEN** a participant authorized under `domain/telegram-gateway` requests `/stop`
- **THEN** the gateway checks current access and applies the same cancellation, invalidation and queue pause rules to that conversation's targeted turn as operator Stop
- **AND** a delayed or duplicate command cannot cancel a successor turn or work in a different topic

#### Scenario: Preserve an admitted correction during fallback

- **WHEN** an original-request reply qualified under Mentions and replies and the gateway confirms non-consumption by the target
- **THEN** it can queue under its original admission after that turn finishes, subject to current access, policy and binding checks
- **AND** a later unaddressed reply to the finished turn cannot acquire that eligibility
