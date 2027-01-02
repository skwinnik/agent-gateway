# system/turn-api Specification

## Purpose

Give the dashboard and external management clients the same durable, observable way to run one Web chat turn and make its pending decisions.

## Requirements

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

### Requirement: Accept a live Web turn

Under `/api/v1/conversations/{conversationId}`, `POST /turns` SHALL accept exactly a client-generated UUIDv4 `requestId` and `text` with the limits of `system/conversation-api`. It MUST check Web access, the original revision, agent availability, permanent locks and daemon execution support. Acceptance SHALL atomically save the user message, initial title if needed, activity and pending turn before dispatch, returning HTTP 202 with the turn.

#### Scenario: Accept the first turn

- **WHEN** a client sends valid text to a writable archived Web chat with a manual title
- **THEN** the returned turn identifies the conversation, turn, request, user message and current state
- **AND** the user message appears once in history, the archive and title are unchanged and a separate assistant response can arrive later

#### Scenario: Refuse before accepting work

- **WHEN** the source is external, the conversation is permanently locked or the selected host is offline or lacks execution support
- **THEN** the gateway returns 409 with `source_read_only` or `conversation_read_only`, or 503 with `daemon_unavailable` or `unsupported_daemon`, respectively
- **AND** no message, queued turn, simulated reply or remote execution results

#### Scenario: Fail the admission transaction

- **WHEN** the gateway cannot commit any part of the accepted work
- **THEN** it rolls back all changes and returns 500 with `internal_error` before dispatch

### Requirement: Deduplicate submissions and serialize turns

The gateway MUST retain a unique request identity within each conversation across restarts. A repeat with identical input SHALL return the original turn's current representation with HTTP 200 without dispatch. Different text under that identity MUST return 409 `request_conflict`. A different request while a turn is outstanding MUST return 409 `turn_in_progress`.

#### Scenario: Response lost after acceptance

- **WHEN** a client repeats the same request after losing its HTTP response, even after the turn finished
- **THEN** the turn and user message IDs are unchanged and the daemon receives no duplicate work

#### Scenario: Competing tabs

- **WHEN** two tabs submit distinct requests concurrently to the same conversation
- **THEN** only one is accepted and a pending permission or fresh-context choice continues to occupy the turn
- **AND** an independent chat with the same agent can accept its own turn

### Requirement: Read execution history

`GET /turns` SHALL return 200 with a `turns` array in submission order and live execution availability. `GET /turns/{turnId}` SHALL return 200 with that conversation's turn. A turn MUST expose its IDs, state, timestamps, ordered message references, safe tool activity, pending decisions, fresh-context boundary and any final stop reason or safe failure code. The original conversation resource MUST retain its message schema.

#### Scenario: Read during streaming and after restart

- **WHEN** messages arrive in several chunks and the client reloads before or after completion
- **THEN** the client can associate accumulated response text with stable message IDs and distinguish partial text from a completed answer
- **AND** committed output, context boundaries, tool status and terminal outcomes survive a gateway restart

#### Scenario: Prompt fails or finishes without text

- **WHEN** a turn receives a known error, an empty result or loses an unconfirmed outcome
- **THEN** the turn records the specific failure, stop reason or `outcome_unknown` respectively, preserving the user message and any partial reply
- **AND** the gateway creates no synthetic assistant message and never automatically repeats a prompt

### Requirement: Stream one conversation's committed progress

`GET /events` under the conversation path SHALL return 200 with `text/event-stream`. Every subscription MUST start with a `snapshot` covering the current conversation and turn state at a cursor. Subsequent `turn` events MUST identify that conversation, the affected turn and a strictly increasing cursor, with enough data to apply committed changes once. Reconnection MUST recover missed state without resubmitting work.

#### Scenario: Observe from two clients

- **WHEN** one client sends and another observes the chat before the prompt completes
- **THEN** both can see ordered text, tool changes, pending decisions and the final outcome without polling
- **AND** neither a different conversation's stream nor `/api/v1/events` receives this chat's content

#### Scenario: Subscriber falls behind

- **WHEN** a subscriber disconnects or cannot drain its output
- **THEN** the gateway can release that subscriber without cancelling the turn or blocking others
- **AND** a new snapshot replaces stale state and includes changes committed during the gap without duplicate text

### Requirement: Confirm fresh context for one waiting turn

Only a definitive loss under `system/acp-sessions` before prompt dispatch SHALL put the turn in `awaiting_context`. `POST /turns/{turnId}/continue` with exactly `{"freshContext":true}` MUST recheck the original binding and authorize a single replacement for that waiting turn. Success returns 202 with the turn. Cancellation or expiry MUST leave earlier history intact without starting a replacement.

#### Scenario: Continue after a restart

- **WHEN** the operator reopens a waiting turn and confirms the fresh start while the binding remains valid and reachable
- **THEN** the gateway records a visible boundary on successful session creation and uses the already saved user message once
- **AND** a second confirmation returns 409 `turn_conflict` without creating another session

#### Scenario: Decline or lose the binding

- **WHEN** the turn is cancelled before confirmation or the original conversation becomes read-only
- **THEN** later confirmation cannot dispatch the pending text and the saved request remains visibly unsent to the agent

### Requirement: Resolve only pending permission options

`POST /turns/{turnId}/permissions/{permissionId}` SHALL accept exactly an offered `optionId`. It MUST validate the conversation, active turn, current binding and pending request before applying the choice to the originating runtime request or Gateway MCP call. Only one decision can win per request. HTTP 202 acknowledges acceptance of that decision, without asserting tool success.

#### Scenario: Competing decisions

- **WHEN** one client answers a permission and a second answers the same request
- **THEN** only the first accepted decision reaches the waiting operation and the other receives 409 `permission_conflict`
- **AND** an unoffered option returns 400 `invalid_request` while the request is pending

#### Scenario: Permission expires or is cancelled

- **WHEN** an approval arrives after expiry, cancellation or loss of the original binding
- **THEN** the gateway refuses it and never delivers it to another session or turn

#### Scenario: Approve an MCP call from either surface

- **WHEN** a Telegram reviewer and an operator in Chats answer the same MCP request
- **THEN** the first valid answer applies to the exact invocation under `system/mcp-tool-execution` and consumes the choice across clients
- **AND** a runtime permission with a similar tool title or call ID cannot consume that approval

### Requirement: Stop a turn without hiding uncertainty

`POST /turns/{turnId}/cancel` with no body SHALL return 202 with the updated turn for an outstanding request. It MUST prevent any pending start and invalidate unresolved decisions. For a dispatched prompt it MUST request cancellation through `system/acp-sessions` and report the actual result if known. A terminal turn MUST reject further controls with 409 `turn_conflict`.

#### Scenario: Stop races with completion

- **WHEN** an operator requests cancellation and the prompt finishes normally before the agent stops it
- **THEN** the final state retains the actual stop reason and output, without inventing a cancelled result

#### Scenario: A binding changes during work

- **WHEN** a move, deletion or runtime loss permanently locks an active chat under `domain/gateway-agents`
- **THEN** the gateway invalidates pending decisions, requests termination of the original work and preserves previously committed history
- **AND** no late event can reopen the chat, dispatch work in the new environment or change a finalized turn

### Requirement: Preserve management compatibility and privacy

All turn operations MUST follow `system/gateway-management-api` for publication, access checks and safe errors, with `Cache-Control: no-store`. They MUST reject malformed input with 400 `invalid_request` and missing or mismatched resources with a scoped 404. Operational logs, raw errors and daemon snapshots MUST exclude prompts, responses, permission details and credentials.

#### Scenario: Existing client sends a demo message

- **WHEN** a client uses the existing `POST /messages` on a writable conversation
- **THEN** the original 201 simulated pair contract remains in effect and no turn is dispatched
- **AND** neither message in the pair becomes input to future ACP sessions

#### Scenario: Inspect and call the published contract

- **WHEN** an external client reads the OpenAPI document and interactive reference
- **THEN** the new paths, event shapes, controls, errors and examples are available on the management listener alone
- **AND** a foreign browser origin receives 403 before reading an event or making a decision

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

### Requirement: Expose pending MCP calls through the existing permission contract

Turn reads and conversation snapshots and events SHALL expose each pending MCP review with its permission ID, expiry, server, tool, safe argument details and exactly `allow_once` and `reject_once` choices. The published contract MUST distinguish these requests from independent runtime permissions. A call whose effect cannot be represented safely for review MUST fail without dispatch.

#### Scenario: Reload during review

- **WHEN** an operator reopens an active thread awaiting MCP review
- **THEN** the same actionable request is visible without raw protocol messages, authentication values or untrusted executable content
- **AND** the existing permission endpoint requires only the offered option ID and no client-supplied arguments

#### Scenario: Revoke before approval

- **WHEN** a tool is disabled while awaiting a decision
- **THEN** the pending action closes, clients receive the updated state and an obsolete answer cannot execute the call
- **AND** independently pending permissions remain actionable until resolved or invalidated

### Requirement: Identify MCP calls in the conversation stream

`GET /events?include=mcp` under the conversation path SHALL include the server display name and exact remote tool name for new calls resolved by Gateway under `system/mcp-tool-execution`. Snapshots and turn events MUST associate those names with the same call ID, position and current status. The only new data retained in activity history MUST be the two names. The default v1 stream MUST keep its existing shape.

#### Scenario: Resolve an invocation during a turn

- **WHEN** Gateway accepts an Ask or Allow invocation for a known target
- **THEN** the opted-in stream identifies the call by its configured server and remote tool before review or dispatch
- **AND** if the runtime already reported progress for that call, the identified activity replaces the placeholder at the same position

#### Scenario: Complete two calls to the same tool

- **WHEN** calls with distinct IDs to the same server and tool settle in reverse order
- **THEN** each update preserves the names and original position of its own call
- **AND** a late runtime update cannot replace the Gateway outcome, including a refusal or uncertain result

#### Scenario: Reconnect after a catalog change

- **WHEN** a client reconnects with the option after a server rename, removal or Gateway restart
- **THEN** the snapshot retains the names recorded at invocation and the latest committed outcome
- **AND** records without a resolved identity remain readable without backfilling names or replaying calls

#### Scenario: Keep invocation data private

- **WHEN** a call carries arguments and returns a result
- **THEN** the saved and streamed activity excludes arguments, result bodies, credentials, endpoint settings and model aliases
- **AND** the existing pending MCP permission contract still supplies safe review details until resolution

#### Scenario: Preserve the default stream

- **WHEN** clients subscribe with and without `include=mcp` to the same conversation
- **THEN** both receive matching cursor and call updates, and only the opted-in stream adds the names to activity
- **AND** duplicate, unknown or invalid query parameters return HTTP 400 with `invalid_request`
