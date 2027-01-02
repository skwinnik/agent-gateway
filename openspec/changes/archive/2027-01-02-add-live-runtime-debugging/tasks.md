# Tasks

## 1. Protocol and privacy

- [x] 1.1 Add strict TypeScript schemas in `packages/protocol` for Debug subscriptions, readiness, scoped events, fragments, gaps and unsubscribe. Test invalid ownership, malformed fields, byte limits, incomplete fragments and ordered reassembly with colocated `.spec.ts` tests.
- [x] 1.2 Add the Debug registration variant and capability helpers. Update both peers, including model checks in `remote.ts` and `daemon-loop.ts`. Extend registration tests for the full preference order, mixed versions, filtered offers, unchanged enrollment and model lookup on both capable variants.
- [x] 1.3 Define safe projections for context, dispatch, ACP and provider records. Test known key and header echoes across chunk boundaries, launch secrets, private reasoning, control characters, unknown fields and oversized values. Verify omissions are explicit and concatenating exposed text cannot recover sentinel credentials.
- [x] 1.4 Update the protocol table and execution flow in `docs/architecture.md`. Check the documented fallback order against negotiation tests and distinguish transient observation from committed progress.

## 2. Live subscription lifecycle

- [x] 2.1 Route Debug controls and events separately at the Gateway endpoint and daemon registration handler. Test pre-acknowledgement rejection, stale connections, replaced instances, expired leases and late frames from a previous subscription.
- [x] 2.2 Implement per-conversation subscription management for Gateway and the daemon. Verify readiness before a first turn, attachment during execution, distinct viewer start boundaries, last-viewer cleanup, environment retirement and shutdown without launching or cancelling work.
- [x] 2.3 Bound diagnostic queues, fragment assembly and delivery independently of session recovery. Use pressure and disconnect tests to verify explicit gaps, unaffected heartbeats, unchanged progress acknowledgements and zero diagnostics on reconciliation.

## 3. ACP observations

- [x] 3.1 Connect the daemon session registry and pool to the live observer before setup and on reuse. Extend pool tests to compare native Append, override, absence, context prefix, warm reuse, resume, load, confirmed replacement and failed setup against the fixture's actual calls.
- [x] 3.2 Observe validated ACP exchanges in `sessions/client.ts` before transcript batching. Verify request and response matching in both directions, same-ID collisions, ordered chunks, tool updates, reverse permission decisions, steering, cancellation and safe failures without changing transcript output.
- [x] 3.3 Test external isolation with concurrent conversations, unrelated session updates, replay and a program reporting a Pi identity. Confirm only the owning observer sees sanitized ACP events and external programs receive no provider diagnostics or credentials.

## 4. Built-in Pi observations

- [x] 4.1 Add the optional private diagnostic channel to bundled Pi execution and bootstrap. Test enable, disable, generation changes, cold and warm children, loss of the channel and launch without it. Verify external launches and compatibility checks keep their original descriptors.
- [x] 4.2 Carry the ACP request identity, call order and purpose through Pi session and provider calls. Compare the projected final request body to a local HTTP server's captured JSON for default, Append and Replace, including compaction, recovery and a failed summary that prevents the assistant call.
- [x] 4.3 Observe the provider stream incrementally. Test fragmented UTF-8 and SSE records, multiple deltas, finish reasons, missing usage, latency, partial cancellation, 401, transport failure and mid-stream attachment. Compare request counts, session entries and ACP output with observation on and off.

## 5. Gateway management stream

- [x] 5.1 Publish the conversation Debug route in `resources.ts`, `management.ts` and `openapi.ts`. Verify stream headers, status, context, exchange and gap schemas, examples, invalid requests, foreign origins, missing chats and unavailable bindings or peers in management tests.
- [x] 5.2 Emit sampled agent and original chat instructions separately from actual coordinator dispatch, controls, acknowledgements and outcomes. Test editing before first send, duplicate admission, queued turns, Telegram attribution and mid-turn attachment with no synthetic observations.
- [x] 5.3 Implement the typed subscription client with cancellation and fresh reconnects. Test a stalled subscriber alongside a healthy one, missing events, stale callbacks, unavailability and retry without replaying traffic or resubmitting a turn.
- [x] 5.4 Use the public-docs skill to update `public-docs/management-api.md` with the route, management access, sensitive content, proxy buffering, lifecycle and loss semantics. Check the documented event examples and errors against OpenAPI and management tests.

## 6. Chats dashboard

- [x] 6.1 Add the opt-in Debug control to the shared Web and Telegram thread header using shared UI Kit controls. Test closed, connecting, live, unavailable and reconnecting states, narrow-screen switching, keyboard access and continued use of the composer and existing decisions.
- [x] 6.2 Build a bounded timeline with correlated rows, timing, expandable inert JSON, partial results, omission and loss markers, and Clear. Verify local eviction and cleanup on close, chat switch and reload, including long and untrusted content, without browser persistence.
- [x] 6.3 Add the Instructions comparison with whitespace-preserving differences. Test an edited agent, an old chat, default and appended Pi text, exact override, context delivery, warm reuse, missed setup, redaction, external provider unavailability and separate compaction calls.
- [x] 6.4 Update the Storybook session mock and Chats stories for Debug closed, waiting, live Pi with a prompt difference and compaction, external ACP with tools, active Telegram, partial capture, interrupted stream, unavailable and reconnected states. Run `pnpm storybook` and verify desktop and mobile layouts, Clear, focus, retry, long JSON and chat controls with local fixtures.
- [x] 6.5 Use the public-docs skill to update `public-docs/chats.md` and `public-docs/agents.md` for opening Debug before sending, joining late, comparing new and existing chats, external limits, privacy and clearing the view. Walk through each example against the matching Web and Telegram stories.

## 7. End-to-end verification

- [x] 7.1 Exercise Gateway, a real WSS daemon, Pi with a local provider and an external ACP fixture together. Compare both live streams with captured fixture traffic for concurrent chats, a warm turn, recovery and a viewer reconnect. Verify no cross-chat observations, repeated calls or trace data in normal APIs, Telegram deliveries, logs, database or session files beyond their usual records.
- [x] 7.2 Run `pnpm check`, `pnpm test` and `pnpm build` from the root. Exercise the packaged Pi entry with the local fixture and verify the same provider observations and ordinary chat behavior as the source entry.
