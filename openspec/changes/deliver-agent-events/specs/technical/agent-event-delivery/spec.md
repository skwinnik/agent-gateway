# Spec Delta

## Purpose

Define interoperable significant-event capture and ordered authenticated HTTPS transfer with durable receipts, bounded retries and local recovery independent of AHP observation.

## ADDED Requirements

### Requirement: Closed version-one envelope

Each event SHALL be one UTF-8 JSON object with required `version: 1`, `eventId`, `type` and `session`, plus exactly the fields of its union variant below. Duplicate keys, unknown fields, unsupported versions/types, BOM, invalid UTF-8, lone surrogates and non-JSON values SHALL be rejected. Total encoded body SHALL be at most 65,536 bytes including all JSON overhead, never the AHP 1 MiB limit.

#### Scenario: Common field validation

- **WHEN** a v1 event is decoded
- **THEN** `eventId` matches `[A-Za-z0-9][A-Za-z0-9._:-]{0,127}`, `session` starts with `ahp-session:/`, and `chat` when required starts with `ahp-chat:/`
- **AND** each resource URI is a nonempty absolute URI of at most 1,024 UTF-8 bytes with no whitespace/control characters; it remains opaque and is never fetched, normalized or used as a path
- **AND** turn, response-part, tool-call, request and alert IDs are nonempty strings of at most 256 UTF-8 bytes without control characters; `title` is 1–256 UTF-8 bytes, `message` and `text` are 1–60,000 UTF-8 bytes; field limits never override the whole-body limit

#### Scenario: Exact field sets

- **WHEN** common fields are valid
- **THEN** only these variant fields are accepted; every listed field is required and there are no optional extension fields

| Type                     | Additional fields                          |
| ------------------------ | ------------------------------------------ |
| `session.created`        | `title`                                    |
| `turn.started`           | `chat`, `turnId`                           |
| `turn.completed`         | `chat`, `turnId`                           |
| `turn.failed`            | `chat`, `turnId`, `message`                |
| `turn.cancelled`         | `chat`, `turnId`                           |
| `reply.final`            | `chat`, `turnId`, `responsePartId`, `text` |
| `notification.requested` | `message`                                  |
| `attention.requested`    | `chat`, `title`, `message`                 |
| `alert.raised`           | `alertId`, `title`, `message`              |
| `alert.cleared`          | `alertId`                                  |
| `question.requested`     | `chat`, `requestId`, `message`             |
| `question.resolved`      | `chat`, `requestId`, `outcome`             |
| `permission.requested`   | `chat`, `turnId`, `toolCallId`, `message`  |
| `permission.resolved`    | `chat`, `turnId`, `toolCallId`, `outcome`  |

- **AND** question outcomes are exactly `answered`, `cancelled` or `expired`; permission outcomes are exactly `approved`, `denied`, `cancelled` or `expired`
- **AND** `requestId` for a question is the AHP `chatInput.request.id`; it requires no invented turn ID, and permission correlation uses the originating pre-execution tool call's chat, turn and tool-call IDs
- **AND** the same session-scoped `alertId` correlates raised/cleared, and final replies use the actual AHP response-part identity rather than a new delivery identity

#### Scenario: Ambiguous or authority-bearing content

- **WHEN** JSON repeats a key, including escaped-equivalent names, or contains extra `agentId`, `actor`, `destination`, channel, grant, resolver or authorization fields
- **THEN** the payload is invalid and cannot alter identity, access or routing
- **AND** nested arbitrary objects, partial-text deltas and transient tool-progress variants are not accepted

### Requirement: Documented v1 examples

Implementations SHALL accept the following synthetic architecture examples under the closed union. All other variants SHALL have corresponding public reference examples verified against the codec. These examples SHALL confer no authority beyond authenticated event storage.

#### Scenario: Attention and permission capture

- **WHEN** a valid enrolled agent sends these separate events with fresh signed attempts
- **THEN** both are valid v1 payloads and keep their original bytes for retries

```json
{
  "version": 1,
  "eventId": "evt-101",
  "type": "attention.requested",
  "session": "ahp-session:/incident-7",
  "chat": "ahp-chat:/incident-chat",
  "title": "Payment service memory usage",
  "message": "Memory usage grew from 400 MB to 1.8 GB in two hours."
}
```

```json
{
  "version": 1,
  "eventId": "evt-102",
  "type": "permission.requested",
  "session": "ahp-session:/incident-7",
  "chat": "ahp-chat:/incident-chat",
  "turnId": "turn-3",
  "toolCallId": "tc-5",
  "message": "Collect a diagnostic snapshot of the payment service?"
}
```

#### Scenario: Final response and resolved request

- **WHEN** a producer records these facts
- **THEN** the final reply retains its exact chat/turn/part correlation and resolution refers to the same immutable decision identity without authorizing execution

```json
{
  "version": 1,
  "eventId": "evt-103",
  "type": "reply.final",
  "session": "ahp-session:/incident-7",
  "chat": "ahp-chat:/incident-chat",
  "turnId": "turn-3",
  "responsePartId": "part-1",
  "text": "The synthetic check finished."
}
```

```json
{
  "version": 1,
  "eventId": "evt-104",
  "type": "permission.resolved",
  "session": "ahp-session:/incident-7",
  "chat": "ahp-chat:/incident-chat",
  "turnId": "turn-3",
  "toolCallId": "tc-5",
  "outcome": "denied"
}
```

### Requirement: Informational AHP correlation

Ingress SHALL scope events to authenticated registration identity, treating AHP identifiers and outcomes as reported facts only. It SHALL accept valid events without a tunnel, catalogue membership or current AHP state. Event ingestion SHALL NOT mutate the session index, route messages, start jobs or resolve requests.

#### Scenario: Same identifiers and unavailable AHP

- **WHEN** two enrolled agents use the same event/session/chat identifiers while AHP is disconnected or never initialized
- **THEN** each event is independently stored under its verified agent ID
- **AND** no resource is fetched, session created, destination selected, approval applied or live observation made current

### Requirement: Atomic producer capture

Host capture-owned minimal transition facts and immutable outbox enqueue SHALL commit atomically through a typed local producer operation. The producer SHALL check expected revision, allocate monotonic sequence and copy exact validated bytes plus SHA-256 bound to saved origin, issuer, registration and certificate. Failure SHALL publish neither mutation nor success. Capture SHALL occur at the owning transition, never through a post-hoc observer.

#### Scenario: Concurrent local capture and retry

- **WHEN** producers race revisions or repeat an event ID
- **THEN** one revision wins, stale producers reread, exact pending retries return the original sequence without another state mutation, and changed content conflicts
- **AND** acknowledged or quarantined IDs remain reserved with their original outcome; recorded local facts cannot advance if enqueue fails

#### Scenario: Significant-fact state transitions

- **WHEN** the typed producer captures session creation, turn boundaries, final reply, alert or request changes
- **THEN** it records revision, event identity, typed correlation and digest with immutable enqueue; runtime alone owns session/turn/alert/request lifecycle validation
- **AND** capture validates no prior lifecycle and seeds no session/turn/request state; a valid terminal event can be captured without a preceding local start/request event, and no second state machine changes execution or approval state

#### Scenario: Crash at capture boundary

- **WHEN** the Host dies before commit or after commit before reporting capture success
- **THEN** validated restart sees respectively neither fact nor outbox entry, or both with the same sequence and immutable bytes
- **AND** AHP listener attachment, reconnect and snapshots cannot create, omit or duplicate captured events

### Requirement: Explicit Host producer and sender commands

The Host SHALL expose `events capture`, `events send`, `events status` and `events resume`, each requiring `--state-dir <absolute-directory>`. Capture SHALL read a bounded stdin event and commit without network. Send SHALL run independently of WSS using only saved enrollment. Status and resume SHALL remain offline. Unknown, duplicated or invalid arguments SHALL fail before activity.

#### Scenario: Actual production command path

- **WHEN** source or isolated built Host executes capture with one event followed by send
- **THEN** stdin completes within five seconds and 65,536 bytes, success follows local commit, and the sender posts the saved bytes over real HTTPS without opening a tunnel or starting work
- **AND** capture prints at most 1,024 bytes of event ID, local sequence and durable outcome; no event content or credentials enter diagnostics

#### Scenario: Same-registration recovery

- **WHEN** a paused operator runs resume after correcting local configuration or restoring access
- **THEN** local identity/configuration checks clear the pause only for the same saved binding; the next fresh proof must still pass remote eligibility
- **AND** expiry, different issuer, replacement registration or changed certificate binding cannot relabel queued or quarantined data; no implicit enrollment or credential rotation occurs

#### Scenario: Short validated Host operations

- **WHEN** capture, claim, renewal, completion, resume or signing accesses Host state
- **THEN** each uses a short validated open/operation/close; no handle remains across waits, signing reopens or network, and signing closes its identity-read handle before asynchronous work
- **AND** existing `/proc/locks` quiescence and protected-copy preflight remain required; contention with another sender, capture, signing or status fails closed as busy and defers/reconciles on a fresh validated open without bypassing checks

### Requirement: Fenced ordered sender

The Host SHALL allow one sender owner per registration and one active head attempt. A durable 15-second lease, renewed every five seconds, SHALL carry a monotonic fencing generation and owner token. Attempts SHALL have persisted deadlines of at most ten seconds. Claims, sends and completion updates SHALL verify ownership, identity and head sequence; no network operation SHALL run inside a transaction.

#### Scenario: Concurrent sender and takeover

- **WHEN** two senders start or an owner crashes or stalls
- **THEN** only the current owner may claim work; takeover waits for lease expiry and the prior attempt deadline, advances fencing and retries the same uncertain head
- **AND** a live owner rechecks fencing after asynchronous signing immediately before transport creation; a failed fence/deadline check prevents transport creation and stale completion cannot acknowledge, quarantine, change retry state or advance the queue; suspension after the final check can still cause a late launch or packet, so timed leases do not guarantee transport exclusion. Such attempts retain the immutable claimed head and gateway dedup makes late duplicates harmless

#### Scenario: Ordered progress and shutdown

- **WHEN** earlier events are pending, delayed or paused
- **THEN** later events wait; only a durable matching receipt or durable quarantine releases the head
- **AND** SIGINT/SIGTERM cancels requests, timers and DNS work and closes storage within five seconds without deleting uncertain events; AHP loss or restart cannot clear the outbox

### Requirement: Finite durable retry scheduling

Every attempt SHALL use fresh proof over the same saved bytes. Attempt count, deadline, selected jitter and fallback retry deadline SHALL persist before network. Retries SHALL use capped exponential full jitter and honor bounded Retry-After. Restarts SHALL preserve delay and uncertainty; temporary failures SHALL never delete or permanently reject the event.

#### Scenario: Backoff and Retry-After

- **WHEN** attempt n fails temporarily
- **THEN** the pre-send selected delay is a uniform integer from 1,000 ms through `min(60,000, 1,000 * 2^min(n,6))`, with n starting at 1; before sending, fallback retry deadline is persisted as attempt deadline plus this delay
- **AND** observed failure persists failure time plus the same selected delay, extended by Retry-After; timeout uses observed timeout time, and restart without a committed failure update uses the pre-send fallback, never merely attempt-start time plus delay
- **AND** valid delta-seconds or HTTP-date Retry-After on 429/503 is a lower bound through 24 hours; greater values pause visibly rather than retry early; malformed values are ignored and past dates contribute zero
- **AND** uncertain restart waits for both recorded attempt deadline and retry time, never resets the attempt count, and handles backward wall-clock changes conservatively; active attempt limits use monotonic time

#### Scenario: Total attempt boundary

- **WHEN** signing, DNS, connect, TLS, write, headers, body or parse stalls
- **THEN** one ten-second total deadline aborts and cleans resources, preserving the head and durable retry schedule
- **AND** typed transport/storage operational failures (including busy, insufficient scratch and I/O) retry/reconcile; typed invalid/expired identity, signer configuration, TLS trust, origin or proxy configuration failures pause without deleting data. Signing preparation must preserve these distinctions through its catch boundary; no exception-string matching is permitted
- **AND** receipt headers are limited to 8,192 bytes and body to 1,024 streamed bytes; redirects, compression, ambiguous JSON and oversize responses cannot acknowledge or quarantine

### Requirement: Immutable gateway acceptance

The gateway SHALL atomically commit unique `(authenticated agentId,eventId)`, exact received bytes, SHA-256, monotonic per-agent acceptance sequence/time, original receipt bytes and pending processing state before ACK. It SHALL recheck current credential, eligibility incarnation and expiry in this transaction. Identical retries SHALL return the original receipt before new-event capacity checks; different bytes SHALL conflict.

#### Scenario: Lost response and subsequent state

- **WHEN** acceptance commits but the response is lost, or later processing state changes
- **THEN** a fresh authenticated identical retry returns the original receipt without changing acceptance order, bytes, digest or pending-work identity
- **AND** equivalent JSON with changed whitespace/key order is a conflicting body, and hash equality alone cannot substitute for exact byte equality

#### Scenario: Concurrent duplicate or conflict

- **WHEN** requests race the same authenticated key with equal or different bytes
- **THEN** at most one event and one pending record commit; equal bytes recover its receipt and differing bytes get conflict without overwriting the winner
- **AND** lookup by an unambiguous valid event ID precedes schema rejection and growth checks: an existing different body conflicts even if its other fields are invalid; distinct accepted events receive distinct increasing sequences, and native producers must serialize their intended order since no wire sequence is invented

#### Scenario: Disable or expiry race

- **WHEN** disable/re-enable, certificate change, proof expiry or leaf/issuer expiry occurs after verification but before the event transaction
- **THEN** stale eligibility cannot commit or return a stored receipt; an already-committed event remains intact and recoverable using a later eligible fresh request

### Requirement: Independent nonce consumption

Nonce admission SHALL commit independently before application validation and acceptance. Digest verification SHALL precede nonce admission. A committed proof SHALL remain consumed even when the event is invalid, conflicts, exceeds capacity, is cancelled or cannot commit. Temporary replay-store/verifier errors SHALL produce retryable outcomes without application success.

#### Scenario: Application rejection and proof reuse

- **WHEN** an admitted signed event fails application validation or storage
- **THEN** reusing that proof cannot enter the application, including after restart; a retry uses fresh proof and may recover an uncertain committed event

#### Scenario: Replay budget and swallowed errors

- **WHEN** the 10,000 live nonce limit is full, registry/replay storage fails, or a verifier suppresses an operational resolver exception
- **THEN** the externally classified result is retryable 503, not credential denial; no new application event or receipt is returned
- **AND** an actual duplicate nonce remains denied, with no second admission

### Requirement: Bounded wire outcomes

The gateway SHALL return bounded no-store responses according to this matrix. Successful receipt JSON SHALL contain exactly `agentId`, `eventId`, `status:"stored"`. Permanent rejection JSON SHALL contain exactly `agentId`, `eventId`, `bodySha256`, `status:"rejected"` and `reason`. Responses SHALL use JSON only for defined envelopes and remain within 1,024 body bytes and 8,192 header bytes.

#### Scenario: Status and action matrix

- **WHEN** an event attempt finishes
- **THEN** the gateway and Host apply the following outcomes, never treating a status code alone as a receipt or permanent application rejection

| Boundary/outcome                                                                                       | Wire response                                                                           | Host action                                                                               |
| ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| New or identical committed event                                                                       | 200 and exact matching stored receipt                                                   | Atomically persist matching receipt and capture outcome with pending/head/payload removal |
| Authenticated invalid schema with unambiguous valid event ID and no existing conflicting body          | 422 with matched rejection, reason `invalid-event`, digest of submitted bytes           | Durable quarantine before progressing                                                     |
| Existing event ID with different bytes                                                                 | 409 with matched rejection, reason `event-conflict`, digest of rejected submitted bytes | Durable quarantine; original gateway event unchanged                                      |
| Authenticated body cannot provide one safe event ID                                                    | Empty 400                                                                               | Retain and retry; cannot permanently classify an unmatched rejection                      |
| Invalid/stale proof, duplicate nonce, invalid/disabled credential or final ineligibility               | Empty 403                                                                               | Pause registration, retain all events; explicit same-registration resume                  |
| Temporary verification, 64 active saturation, live nonce capacity, busy/full/write/sync/commit failure | Empty 503, optional bounded Retry-After                                                 | Retain and retry                                                                          |
| Rate limiting                                                                                          | 429, optional bounded Retry-After                                                       | Retain and retry                                                                          |
| Wrong origin, method, path, query or no configured ingress                                             | Empty 404                                                                               | Retain and retry; expose unavailable endpoint                                             |
| Declared/chunked body above 65,536 bytes or headers above 8,192                                        | Bounded neutral 403 or transport close before nonce                                     | Never quarantine; local producer/sender must prevent these requests                       |
| Missing/duplicate/unsupported Content-Type or any Content-Encoding on request                          | Empty 415 before nonce                                                                  | Retain and retry; never quarantine                                                        |
| Authentication deadline or cancellation                                                                | Bounded close, no success                                                               | Retain and retry                                                                          |
| Unexpected status, redirect, lost/truncated/malformed/mismatched response, generic proxy 4xx/5xx       | No trusted application outcome                                                          | Retain and retry; generic 401/403 instead pauses credentials/access without deleting data |

- **AND** 422/409 is trusted only over verified TLS at the exact saved origin with matching assigned agent ID, event ID and lowercase 64-hex SHA-256 of attempted bytes; ambiguous/missing identity or digest cannot quarantine
- **AND** a safe event ID requires syntactically valid, duplicate-key-free JSON with one valid top-level event ID; malformed/ambiguous bodies receive unmatched 400, never an invented identity
- **AND** authentication consumes no nonce for over-limit bodies, bad digest or invalid proof; after nonce commit every application outcome leaves it spent

#### Scenario: Unambiguous media at both ends

- **WHEN** an event request or receipt/rejection envelope crosses the HTTPS boundary
- **THEN** it uses exactly one `Content-Type: application/json` with no parameters, comparing media tokens case-insensitively and allowing surrounding HTTP whitespace; Content-Encoding is absent and transparent decoding is disabled
- **AND** the gateway rejects missing, duplicate or unsupported request media and any Content-Encoding with empty 415 before nonce admission; the Host cannot acknowledge or quarantine responses with missing, duplicate or unsupported media or any Content-Encoding
- **AND** neutral empty responses have no Content-Type; raw body and header limits still apply and no media header changes identity, authority or digest validation

#### Scenario: Original receipt bytes

- **WHEN** the synthetic registered identity `00000000-0000-4000-8000-000000000001` stores `evt-101`
- **THEN** the first and all identical fresh-proof retries return the exact committed response body below, irrespective of later processing state

```json
{ "agentId": "00000000-0000-4000-8000-000000000001", "eventId": "evt-101", "status": "stored" }
```

### Requirement: Durable quarantine and acknowledgement recovery

Only a trustworthy matched invalid/conflict response SHALL quarantine an event. Quarantine SHALL retain immutable bytes, identity, order, rejection and time durably and expose an operator-visible reason. Matching receipt, capture outcome and pending/head/payload removal SHALL commit in one atomic Host transaction. Commit uncertainty SHALL retire the storage handle and reconcile on a validated reopen.

#### Scenario: Quarantine or ACK write fails

- **WHEN** a valid response arrives but the Host cannot commit the resulting state
- **THEN** it does not advance to later events until reopen establishes the durable result; absent success is not proof of absent commit
- **AND** invalid local configuration/credentials or changed identity pauses without any quarantine, while temporary local storage faults retain retryable work
- **AND** corrected rejected content needs a fresh ID; quarantine is never silently edited, deleted or retried as another agent

### Requirement: Capacity with retained identity

Both stores SHALL retain the existing 8 MiB database cap. Event growth SHALL leave a 2 MiB logical reserve, with at most 4,096 event identities and 4 MiB retained event bodies per store. Host producer facts SHALL be at most 1,024 records and 1 MiB. Pending/quarantined events and gateway dedup identities SHALL never be evicted or expire on a timer.

#### Scenario: New growth under pressure

- **WHEN** a new capture or gateway acceptance would exceed 6 MiB committed pages, an event/fact bound, 16 MiB WAL+SHM, or leave less than 32 MiB available filesystem bytes after estimated growth
- **THEN** it fails without capture/acceptance success, retaining prior state; the gateway returns retryable pressure
- **AND** dedup lookup precedes new-event limits, so identical verified retries still return the original receipt when authentication and required storage work remain possible
- **AND** existing storage-open/inspection reserves remain enforced in addition to the event admission floor; reserve supports terminal metadata and other existing state but never bypasses the 8 MiB hard cap; pinned WAL readers cause pressure rather than deletion; checkpoint maintenance remains available under growth pressure, and after reader release a safe restart/truncate checkpoint and physical WAL+SHM remeasurement permit admission to resume without a high-water deadlock or manual sidecar deletion

#### Scenario: Reserve and hard failure

- **WHEN** capture has stopped at its soft limit or a real FULL/EIO/sync fault occurs
- **THEN** receipt/quarantine updates can use the reserve while durable writes remain possible; otherwise no ACK or false progress escapes
- **AND** gateway exact bytes, digest and receipts remain retained even after a later processing-state transition; Host may remove only acknowledged payloads while retaining compact capture identity/digest/outcome

### Requirement: Local inspection and recovery

Host and gateway SHALL expose offline `events status --state-dir <absolute-directory>` without original-state mutation or migration. Status SHALL show counts, ordered metadata, oldest pending age, retry/pause/quarantine reason and logical/WAL/free-space capacity. It SHALL omit payloads and credentials and return at most 32 KiB with `--limit` 1–100, default 20, and optional opaque `--after` cursor.

#### Scenario: Inspect unavailable or recovering delivery

- **WHEN** AHP, HTTPS or channels are down, or storage is full
- **THEN** logical event fullness still permits inspection when originals are quiescent and scratch is sufficient; gateway serving must be stopped before status, and missing/invalid state exits nonzero without creation
- **AND** existing protected-copy inspection checks and reserve of four times filesystem-block-rounded database-plus-WAL copy size plus 64 MiB remain enforced; busy originals or insufficient inspection resources report bounded unavailable without claiming queue contents or mutating originals
- **AND** recovery guidance preserves the database and sidecars, corrects the fault and reconciles the same identity; it never deletes WAL, resets dedup or equates missing ACK with missing commit

#### Scenario: Byte-bounded resumable status pages

- **WHEN** metadata reaches the requested item limit or the 32 KiB encoded response bound, including summary and cursor
- **THEN** status emits only rows that fit and a cursor after the last emitted row; continuation begins with the first excluded row, without truncating JSON or skipping metadata
- **AND** synthetic full stores with maximum-length IDs and all queue categories can be traversed to completion with bounded pages, including when logically full; busy or insufficient-scratch fixtures instead return safe unavailable without claiming contents

### Requirement: Isolated interoperability evidence

Local or pre-merge acceptance SHALL exercise a minimal independent signing/encoding replay fixture and the actual Host CLI over real synthetic HTTPS, against Node 24 source, isolated copied bundles and the actual accepted packed gateway. Test transport redirection SHALL preserve TLS hostname verification, SNI, Host, signed authority and exact body bytes.

#### Scenario: Real delivery without AHP

- **WHEN** the native replay fixture submits fixed saved bytes and the Host captures and sends while AHP has never connected or remains down across restarts
- **THEN** ordered receipts, proxy retries, lost replies, malformed responses, credential pause/recovery, overload, replay saturation, capacity, races and crash/fault recovery pass with bounded child cleanup
- **AND** the native fixture persists only fixed replay inputs and minimal restart progress with independent receipt checks; it implements no second production outbox, lease engine or lifecycle model
- **AND** inherited tunnel/observation, admin/browser, channel, enrollment, storage, offline and actual-package suites remain required; no live service, publication or deployment condition substitutes for pre-merge evidence
