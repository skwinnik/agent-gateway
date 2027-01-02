# Design

## Context

`History.createConversation` copies instructions at creation. `Coordinator.command` reads that copy at dispatch and resolves current Pi credentials separately. `Pool.prepare` may reuse a live process, create a session or recover one. Instructions can travel in setup, in the first prompt or through existing session state. The saved delivery marker contains only the method.

`sessions/client.ts` parses both sides of ACP. `Prompt` then filters updates and batches text. Pi runs in a separate process, builds its own context and passes an SDK-serialized body to `fetch`. Compaction and the assistant reply can each call the provider in one turn. Existing conversation events serialize committed state, and `Registry.publish` retains progress for acknowledgement and recovery. Neither channel has live-only semantics.

## Goals / Non-Goals

- Correlate evidence from dispatch, ACP and Pi HTTP calls without changing prompts, retries, session reuse, streaming or cancellation.
- Let a viewer join before dispatch or mid-turn. Bound memory and isolate slow readers.
- Keep provider credentials, private reasoning and untrusted opaque fields outside the diagnostic stream.
- Exclude persistent traces, automatic replay, global capture, CLI support, traffic interception and external runtime modifications. The inspector can establish what Pi attempted to send and what response it observed. It cannot establish how a remote model interpreted the instructions.

## Decisions

### 1. Subscribe from the selected thread

Place **Debug** in the shared thread header in `components/chats.tsx`. The current `ChatMenu` only renders for Web. Keep Debug separate from **Chat details**, the transcript and the fresh-context dialog. Give the panel a split layout on wide screens and a switch between chat and inspector on narrow screens that preserves the mounted subscription and composer. Entering a different chat, closing Debug or leaving Chats aborts it and drops all panel state. Initial page load leaves it closed.

Use a dedicated `GET /api/v1/conversations/{conversationId}/debug` response over SSE. A separate stream avoids changing snapshots, observation by ordinary chat viewers and durable cursor semantics. Register the route through `resources.ts`, `management.ts`, `openapi.ts` and the typed management client. Use normal Host, Origin and resource validation, no caching or proxy buffering. Use an abortable client with explicit error and reconnect handling. Never put payloads or subscription state in URLs or browser storage.

Show connecting until the daemon confirms observation. Emit fresh configuration context at attachment and at each observed dispatch. Label when the comparison was sampled. Read the current agent settings and the chat's private instruction snapshot independently. Include the active turn identity when joining late. Keep fields outside ordinary conversation responses. Stream future observations only. A reconnect creates a new subscription and a visible gap. Never use a cursor to catch up.

### 2. Negotiate a separate family of transient messages

Prepend `agent-gateway.v1.sessions.assistants.models.debug` to registration offers in `packages/protocol`. Keep all earlier options and base enrollment. Generalize the existing assistants and model-listing checks, including exact comparisons in `gateway/src/remote.ts` and `daemon/src/daemon-loop.ts`. A new variant follows existing negotiation and protects older peers whose strict decoders can terminate the registration on unknown messages.

Route validated `debug.subscribe`, `debug.ready`, `debug.event` and `debug.unsubscribe` frames separately from session replies and runtime RPCs. Use an opaque subscription ID, the acknowledged registration and daemon instance, conversation ID and original environment revision. Derive these from Gateway state. Check the execution owner including turn ID for each observation, even across cancellation and terminal races. Keep a bounded correlation entry for the final observations of a just-completed prompt. Discard frames from retired subscriptions, bindings or registrations. Session IDs alone can collide across processes.

Share an upstream subscription for simultaneous viewers of one scope. Each viewer starts at its own attachment boundary, including when a large event is in flight. Drop unsent fragments for departed viewers. On last close, detach the daemon observer. Give subscriptions a renewable lease to bound orphaned work if cleanup is lost. Disconnect, invalidation, environment retirement or shutdown clears the old scope. Retrying creates fresh identifiers after checking eligibility again. A viewer cannot initiate a launch, submit a message or approve an action by subscribing.

Keep transport independent of `sessions.progress`, its backlog, sequence, acknowledgement and reconciliation. Use small bounded fragments under the existing 256 KiB frame limit, an observation ID and ordered part indices for larger sanitized payloads. Validate total size and assembly lifetime. Discard incomplete assemblies and signal loss. Prioritize session traffic, drop diagnostics before WSS pressure threatens the registration, and release a blocked SSE reader independently. No execution path waits for a diagnostic consumer.

### 3. Observe actual traffic and correlate calls

| Observation point              | Evidence and correlation                                                                                                                                                                                                                                                                                                                      |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Gateway coordinator            | Project safe fields from actual dispatch and controls. Distinguish sending from acceptance, rejection and the observed terminal result. Ignore command construction during admission checks.                                                                                                                                                  |
| Daemon session pool and client | Associate the current execution owner before initialization and refresh it for each reused slot. Observe outgoing writes and validated incoming ACP frames before filtering and batching. Correlate JSON-RPC requests and results by process, direction and ID. Label setup, replay, reuse, steering, permission and cancellation separately. |
| Built-in Pi                    | Link each provider call to the process and ACP prompt request ID exposed by the SDK handler. Assign a per-prompt call index and an explicit purpose at the two `model.complete` call sites. Preserve ordering within each call.                                                                                                               |

Use an optional private duplex pipe on descriptor 4 for bundled Pi execution. Leave the existing one-shot bootstrap on descriptor 3 and ACP stdio unchanged. Make the new pipe available at launch even for an initially unwatched session so a warm child can be observed later. Signal its availability via private bootstrap. Never supply it to external programs or runtime checks. Pass the initial observation state at launch. Subsequent enable and disable messages carry a subscription generation. Acknowledge readiness for an existing child before claiming full coverage. Ignore stale generations and late frames from a previous prompt. Pipe loss disables diagnostics only.

Read the final serialized `init.body` at the custom fetch boundary in `runtimes/pi/provider.ts`. Constructing it again from the session would miss SDK transformations. Observe successful SSE records incrementally as the SDK consumes the same bytes, preserving cancellation and backpressure. Handle split UTF-8 characters and multiple records per chunk. Avoid an unbounded cloned response. Project allowed delta, finish and usage fields, HTTP status, elapsed time and time to first content. Preserve the existing cancellation of non-success response bodies. Report a safe error category and status. Never issue an extra request to diagnose a failure.

### 4. Sanitize before transport

Use explicit, typed projections at each source and strict validation on receipt. Never serialize a whole launch, bootstrap, WebSocket command, environment, request headers, stderr, raw exception, ACP private metadata or opaque tool result. Show the method and safe route, model, ordered messages, observable parameters and response fields. Allow reviewed tool descriptions, statuses and permission choices. Represent omitted or unsupported fields explicitly. Render all debug content as inert text with escaped controls.

Filter known secrets and credential patterns before publishing, including in echoed content. Keep bounded carry-over for matches split across text chunks and fail closed on unsafe or unbounded values. Apply the same rules to JSON, summary rows and comparisons. Sensitive user-supplied prose may remain visible. Management has no separate login, so explain the exposure at the point of use and in operator docs. Do not retain a second copy of provider settings for diagnostics.

### 5. Separate observations from interpretation

Use a bounded, per-panel in-memory list grouped by turn with expandable JSON, local arrival order, source timestamps, directions and correlation IDs. Show monotonic elapsed times from the measuring process. Cross-host clocks may differ. Mark gaps, omissions, truncation and local eviction. **Clear** discards displayed evidence without changing the subscription or another viewer.

The **Instructions** view compares sampled configuration and original chat settings (mode and text), observed ACP blocks, and Pi's actual assistant system content. Map Replace to ACP `override`. Preserve whitespace and show Append's default prefix and separator. Show the first context block as user context. Identify reused setup and missed setup distinctly. Never infer a missing prompt from an unobserved, incomplete or redacted stage. Keep compaction calls inspectable and out of the assistant comparison. A trace contains no automatic inference about a third-party program's HTTP traffic.

## Risks / Trade-offs

- Large histories or slow viewers → bound queue sizes, reassembly and rendered content. Prefer an explicit gap over slowing a turn.
- Diagnostics attached after the first request → report partial coverage and allow inspection of the next call without forcing a fresh session.
- A malicious or misconfigured runtime echoes secrets → project only supported fields, suppress unsafe data and test sentinels across split frames. Keep arbitrary process output private.
- A read-only Telegram thread can represent an active route → check the original binding and live execution eligibility independently of Web send access. No diagnostic data goes to Telegram.

## Migration Plan

Ship the shared contracts with Gateway and daemon. Upgrade either side first. A mixed pair retains its highest common capabilities and reports Debug unavailable. Enable the panel on a compatible pair and verify against a local provider and an external fixture. Roll back either side to remove live inspection after reconnection. There is no stored trace format or schema to migrate.
