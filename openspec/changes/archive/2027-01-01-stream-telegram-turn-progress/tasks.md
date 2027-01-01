# Tasks

## 1. Capture live Telegram progress

- [x] 1.1 Add the turn, block and delivery revision records in `apps/gateway/src/telegram/schema.ts` and mark new Telegram turns at admission, including queue promotion. In `schema.spec.ts` and `migration.spec.ts` open fresh and upgraded stores twice. Verify old deliveries and pending reviews survive, pre-upgrade active turns finish once in their original mode and completed history creates no sends.
- [x] 1.2 Wire accepted events in `turns.ts` and `store.ts` to a Telegram progress handler in the history transaction. In `turns.spec.ts` and `telegram/delivery.spec.ts` verify duplicate sequences, gaps, rollback, stale owners and Web progress create no Telegram work. Verify accepted progress is available to the worker before the turn ends.
- [x] 1.3 Group text by resolved message identity and track consecutive anonymous chunks. Test adjacent distinct replies, anonymous text on either side of a tool, late chunks for an explicit ID, whitespace, confirmed steering and queue promotion. Assert the original request remains the reply target and user text is never echoed.
- [x] 1.4 Group first-seen calls into series and update the matching line by call ID. Test repeated kinds, reversed completions, late updates across series, sparse fields and `Tool · unknown`. Inspect private, group and topic payloads for absence of tool titles, IDs, commands, paths and results. Keep permission details covered separately in `reviews.spec.ts`.

## 2. Deliver replies and tool updates in order

- [x] 2.1 Extend `telegram/delivery.ts` to send new parts with `sendMessage` and update acknowledged parts with `editMessageText`. In `delivery.spec.ts` drain between events for the two-reply, two-call example. Assert three sends in order, two lines in the middle message, stable edit targets, disabled previews, the exact topic and no fourth send on completion.
- [x] 2.2 Combine pending changes per part and pace edits. With a controlled clock and delayed transport, verify rapid chunks and updates during sends or edits converge on the latest content, unchanged bodies cause no edit, and a pending timer leaves unrelated chats and review prompts usable.
- [x] 2.3 Extend the existing Unicode delivery test for a visible tool series. Exercise emoji at the text boundary, growth past 4,096 units and a multi-part series with late status changes. Verify exact text reconstruction, intact lines, stable parts and ordered continuation sends.
- [x] 2.4 Replace final concatenation for live turns with a final flush and safe outcome handling. In `delivery.spec.ts` cover normal text, empty and tools-only results, limits, refusal, cancellation, timeout, failure and unknown execution. Check partial output remains and each applicable notice appears once without replaying text.
- [x] 2.5 Use the public-docs skill to update `public-docs/telegram.md` with the three-message example, edits, long replies, tool privacy, separate approval prompts and partial results. Compare the example against the fake Telegram transport's final messages.

## 3. Preserve delivery across interruptions

- [x] 3.1 Recheck scope in `telegram/routes.ts` and `telegram/delivery.ts` for pending and in-flight work. Test disable and re-enable, access loss, topic reassignment, retired conversations and stale reader acknowledgements. Verify no abandoned output resumes or crosses a route.
- [x] 3.2 Extend delivery recovery and retry handling for sends and edits. In `delivery.spec.ts` and `polling.spec.ts` exercise 429 with newer content, 401 with credential synchronization, forbidden targets, lost responses and restarts before and after acknowledgement. Verify confirmed IDs survive, ambiguous attempts stay unknown, dependent parts stop, independent final replies remain eligible and the agent runs once.
- [x] 3.3 Verify the existing Telegram audit in `routes.spec.ts` and `management.spec.ts` exposes one current result per delivered part under its originating request. Check that edits preserve the message ID, safe diagnostics remain separate from execution, and private delivery metadata stays outside the public response.
- [x] 3.4 Update the **Pages/Chats** Storybook fixtures for **Telegram Read Only** with two answers and a tool delivery. Add pending and interrupted delivery examples. Run `pnpm storybook` and inspect the reply summary and Chat details at mobile and desktop widths and after reconnecting. Check for one entry per part, the correct delivery states and no Web composer.
- [x] 3.5 Document the live delivery transaction, upgrade boundary and rollback drain in `docs/architecture.md`. Check the sequence against migration and interruption tests. Use the public-docs skill to update `public-docs/telegram.md` with steps to check an uncertain edit in Chats before resubmitting.

## 4. Show typing during active work

- [x] 4.1 Add a cancellable typing task to the active reader in `telegram/polling.ts`. Using a controlled clock in `polling.spec.ts`, verify `sendChatAction` with `typing` at active start, every four seconds during quiet tool execution and after an intermediate send. Check private, General and named topic targets, including simultaneous conversations.
- [x] 4.2 Gate each refresh on current work, route and reader identity. Test permission and fresh-context waits, reconnection, resume, queue promotion, cancellation, terminal outcomes, revocation and shutdown. Assert no overlapping requests, timer leaks, queued-only signals or stale refreshes after restart.
- [x] 4.3 Simulate stalled typing, 429, 401 and transport failure. Verify replies, decisions and reactions can proceed independently, retry delays and credential handling are respected, and no typing receipt or history row appears.
- [x] 4.4 Use the public-docs skill to describe typing in `public-docs/telegram.md`. Check the documented active, paused and finished states against the timer tests, including the brief delay before the indicator disappears.

## 5. Verify the integrated change

- [x] 5.1 Run the reported sequence through the gateway with the fake Telegram transport, pausing during a tool call and restarting after an acknowledged message. Verify typing resumes only for eligible work and the final chat contains the first reply, one updated two-line tool message and the final reply exactly once.
- [x] 5.2 Run `pnpm check`, `pnpm test`, `pnpm build` and `pnpm exec openspec validate stream-telegram-turn-progress --strict` from the repository root. Confirm all pass.
