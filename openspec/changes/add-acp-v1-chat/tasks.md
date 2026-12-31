# Tasks

## 1. Negotiate the execution protocol

- [x] 1.1 Add TypeScript schemas in `packages/protocol` for the sessions extension, owner identity, start, progress, acknowledgements, reconciliation and controls. In colocated tests reject mixed IDs, launch overrides, unknown commands and oversized frames.
- [x] 1.2 Update daemon connection offers and gateway selection in `connection.ts` and `endpoint.ts`. Test new peers, both mixed-version directions, base enrollment and the unchanged runtime-only fallback in the connection and endpoint suites.
- [x] 1.3 Separate execution traffic from runtime RPC handling after registration in `daemon-loop.ts` and the gateway endpoint. Test an immediate first frame, pre-registration rejection, stale sockets, concurrent runtime checks and heartbeat traffic during a pending turn.
- [x] 1.4 Update the protocol section in `docs/architecture.md`. Check the documented negotiation matrix and registration sequence against the connection tests.

## 2. Run an ACP v1 session on the host

- [x] 2.1 Extract shared launch and process-group cleanup from `runtimes/check.ts`. Keep the check's temporary directory and single request. Run its existing tests and add coverage for inaccessible workspaces, literal arguments, missing runtimes and private environment handling during live launches.
- [x] 2.2 Build a scripted TypeScript stdio agent fixture and connect the daemon through the stable SDK. Verify a correlated v1 initialization with minimal capabilities, split UTF-8 frames, malformed input, unsupported versions, timeouts, output bounds, stderr isolation and safe authentication errors.
- [x] 2.3 Implement conversation-scoped sessions, private binding identifiers, idle eviction and process limits. Test separate contexts on a shared runtime, same-session reuse, a changed definition under the same ID, missing binding evidence, optional close, child cleanup and service shutdown.
- [x] 2.4 Implement native resume and load with capability checks and a replay phase. Verify both, either and neither capability, missing-session evidence, transient errors, no replayed transcript or tool actions and no prompt until setup acknowledgement.
- [x] 2.5 Stream text and tool changes and preserve correlated stop reasons. Test interleaved chunks with and without IDs, tool patches, empty replies, all five stop reasons, foreign sessions, ignored thoughts and process death after dispatch.
- [x] 2.6 Implement pending permission correlation and cancellation. Verify reverse-order choices, invalid and expired decisions, cancellation of every pending request, late tool updates, normal completion racing Stop and forced cleanup of an unresponsive agent.
- [x] 2.7 Use the public-docs skill to update `public-docs/runtimes.md` for diagnostics versus execution, provider setup on the host, workspace access and permissions. Verify the instructions against a check-only fixture and an authentication-required session.

## 3. Persist turns and enforce lifecycle rules

- [x] 3.1 Add the execution tables, references, cursors and uniqueness constraints in the gateway store. In `store.spec.ts` migrate an existing database twice and reopen it. Verify preserved credentials, Demo history, message IDs, archive flags, locks and no invented sessions.
- [x] 3.2 Implement atomic request admission and duplicate lookup alongside `History.send`. Test rollback, manual titles, archived chats, duplicate IDs across restart, changed payloads, two simultaneous sends, a legacy demo send and unrelated conversations.
- [x] 3.3 Persist ordered text, tool progress, pending decisions, sequence checkpoints and terminal outcomes. Test duplicate and missing sequences, partial response recovery, failed commits, empty results and rejection of events after finalization.
- [x] 3.4 Implement the waiting state, single-use fresh-context confirmation and session replacement transaction. Test confirmation, cancellation, expiry, a changed binding during the wait and recovery of the pending message and boundary after restart.
- [x] 3.5 Connect permanent locks in history, binding reconciliation and daemon deletion to invalidation of pending actions and post-commit cancellation. Test both race orderings, storage rollback, rename-only edits, archived chats and isolation of agents sharing a runtime.
- [x] 3.6 Update the conversation and session sections of `docs/architecture.md`. Check the lifecycle table against the migration, ownership and interruption tests.

## 4. Deliver and recover execution over WSS

- [x] 4.1 Wire the gateway coordinator and daemon session manager to the negotiated dispatcher. Verify commit before start and before prompt, unique execution per turn, no stale dispatch and no simulated fallback with a real WSS test pair.
- [x] 4.2 Keep active daemon work across eligible reconnects and implement bounded event retention, contiguous acknowledgements and recovery by owner. Test lost acknowledgements, out-of-order events, completion offline and gateway restart without repeating the prompt.
- [x] 4.3 Route confirmation, permission and Stop controls to the exact pending work. Test a lost decision reply, crossed IDs, cancellation before setup, changed credentials, revoked access, daemon replacement and an expired disconnected request without any automatic approval.
- [x] 4.4 Enforce recovery deadlines, capacity, output limits and shutdown cleanup using controllable clocks. Verify abandoned work ends, partial text survives, unknown outcomes stay explicit and unrelated runtime calls still work.
- [x] 4.5 Update recovery guidance in `docs/architecture.md`. Compare each transport, process and ambiguous-outcome example with its WSS test and confirm no management RPC is replayed.

## 5. Publish the turn API and event stream

- [x] 5.1 Add strict submission, list and detail routes to the management server, typed client and OpenAPI. In `management.spec.ts` verify 202 acceptance, 200 deduplication, input bounds, scoped 404s, access conflicts, unavailable hosts and the existing 201 simulation contract.
- [x] 5.2 Publish fresh-context, permission and cancellation controls. Exercise competing clients, invalid options, stale decisions, expiry and cancellation races through the documented HTTP shapes. Verify only the winning control reaches the daemon.
- [x] 5.3 Implement conversation SSE snapshots, ordered changes and slow-client cleanup. Test two observers, isolation between chats, subscription during a commit, gap recovery, focus refresh, browser disconnect and server shutdown without transcript leakage into daemon events.
- [x] 5.4 Verify all new routes and event schemas against `/api/v1/openapi.json` and `/docs`. Test Host, Origin, no-store, WSS listener separation and canary secrets in logs, errors, rejected agent data and permission details.
- [x] 5.5 Use the public-docs skill to update `public-docs/management-api.md`. Run the published examples for starting, observing, stopping and confirming a turn, answering permissions, checking uncertain delivery and using the unchanged demo endpoint.

## 6. Connect the Web chat

- [x] 6.1 Update the chat layout, creation dialog and transcript to identify live execution and the original target. Test old Demo badges, no launch while browsing, writable archived chats, offline and unsupported hosts, provider errors and permanent read-only explanations.
- [x] 6.2 Feed assistant-ui from the conversation snapshot and committed events. Remove the simulated reveal timer. Test Enter and Shift+Enter, partial text, tool progress, late events after navigation, loading two chats, reload and a lost submit response without resubmission.
- [x] 6.3 Add accessible permission review and Stop controls. Test multiple requests, clear option scopes, untrusted Markdown and paths, untruncated commands, cancellation from a second tab and accurate display of refusal, limits, failure and unknown outcomes.
- [x] 6.4 Add the fresh-context choice and durable boundary. Test both choices, unsent message display, loss of eligibility during review and persistence of old history without duplicate bubbles on desktop and mobile.
- [x] 6.5 Use the public-docs skill to update `public-docs/overview.md`, `public-docs/agents.md` and `public-docs/chats.md`. Follow the documented live send, tool review, Stop, recovery, upgrade and historical Demo workflows and verify cross-links and warnings about host access and provider costs.

## 7. Integration verification

- [x] 7.1 Run `pnpm check`, `pnpm test` and `pnpm build` from the root and `pnpm exec openspec validate add-acp-v1-chat --strict`. Verify every check passes with the repository release-age policy intact.
- [x] 7.2 Exercise the built gateway, daemon and scripted agent from a desktop browser, mobile layout and second HTTP client. Verify two turns share context, a second chat stays isolated, permission and Stop work, and reloading mid-response yields one complete transcript.
- [x] 7.3 Interrupt WSS, restart the gateway and terminate the agent in separate runs. Inspect the fixture's request trace for no duplicate prompts, clean native replay and one fresh prompt containing only the pending message after confirmation. Verify declining a fresh start sends no prompt and the old history remains readable.
