# Design

## Context

The runtime check gets its border from an outlined button. Other status labels use the UI Kit's unframed dot badge. Agent Basics places a small tooltip trigger beside a separate value. The dashboard also prints raw runtime IDs in several places and shares workspace formatting between Configuration, agent search and Chats.

Telegram's `planSettings` already computes the assignments and moves for a draft. It flattens the comparison into strings before the settings preview and dialog render them. The same helpers also describe reserved exceptions, enablement and disconnection. The CLI and bot generate their own plain text.

## Goals / Non-Goals

**Goals**

Keep presentation close to the data that supplies it. Use the same assignment facts for review and submission, and keep the compact status treatment in the UI Kit. See [the proposal](proposal.md) for the operator goals.

**Non-goals**

Leave stored bindings, chat snapshots, access rules, Telegram commands, callback handling and API payloads intact. Preserve supplied text and historical messages. This change does not transfer a bot account or add a new way to assign access.

## Decisions

### Compare assignments by scope

Keep the existing `claims`, `scopeKey` and `Move` contract. In `telegram-assignments.ts`, return structured comparisons alongside the existing write data. Each comparison carries the affected scope, operation, saved assignment and proposed assignment or absence. Render names through the existing directory and agent labels at display time. Parsing warning strings would lose identity when names repeat or contain punctuation.

- For a move, pair the saved owner of the exact scope with the incoming claim. Keep the saved owner's ID in the write. Group-wide moves preserve explicit exceptions, including General.
- For a released topic, keep its original location as the heading. Look up the successor in the final group defaults after all draft edits. Show inheritance or **No access** explicitly. A group default can leave the same agent in charge.
- Compare owner IDs, enablement, private enablement where applicable and effective audiences by identity, ignoring list order. Keep configured audience, unavailable owner and disabled access distinct. Reuse the comparison for the inline preview and the dialog. Render the relevant facts in exception, coverage, conflict and disconnect views without adding confirmation steps.

### Show one decision per affected location

Keep the action **Review move** and dialog **Move assignments**. Identify the bot once in the dialog. The following example illustrates a private assignment on an otherwise unchanged bot.

**Private user**

**Pavel**

| Field         | Before  | After             |
| ------------- | ------- | ----------------- |
| Agent         | Agent   | **Gateway Coder** |
| Connection    | Enabled | Enabled           |
| Private chats | Enabled | Enabled           |

> Changing agents stops work in the affected chats. The next request starts a new conversation. Earlier history stays in Chats.

**Cancel** **Confirm move**

Give the changed field and its new value additional emphasis. Keep the headings available to assistive technology. The heading identifies the sole private user. Group comparisons include the group, topic scope and a separate **Audience** field with the selected names, **Everyone** or **Nobody**. Label any unchanged topic exceptions separately. For a disabled destination, explicitly say that access is reserved and explain why requests cannot reach it.

Use a responsive grid of labelled sections inside the existing kit dialog. Stack the two sides within each location on narrow screens. A single wide table across all assignments would separate each location from its result on phones. Show the consequence warning once, conditional on what actually changes. Leave cancel, revision checks, pending guards, conflict recovery and the single settings write in `SettingsEditor`. Reuse the comparison for **Release topics**.

Remove the static dashboard/API paragraph in the shared approval rules view. Render the persistent-choice warning only when the effective policy is **Everyone with access**, including inherited values. Avoid an empty hint row.

### Align statuses with their surroundings

Keep the frame for standalone `Badge` statuses and the gateway connection indicator. Preserve the named live region, compact mobile label and independent pill variant. Use the inline variant inside outlined check buttons and in columns with visible headings. This keeps the marker aligned with the column label and leaves each button with a single outline.

The kit's `badge-frame` utility supplies the same border, radius and spacing wherever a frame is needed. Agents and Telegram bots apply it to inline statuses when the table container hides the header and switches to cards. Daemons retains its headings and uses inline statuses at every width.

In **Basics**, render daemon and runtime names as plain values. Place a warning triangle beside each affected value and attach a keyboard and touch accessible tooltip only to the icon. Reuse the daemon connection guidance from agent readiness. An offline, pending or unknown daemon leaves a valid runtime binding unmarked. Explain a removed runtime separately. If the daemon was deleted, explain the deletion and the resulting unavailable runtime.

In `runtimes.tsx`, use one toolbar for the heading, count and list actions. Omit the host name, status and back button from this toolbar. Keep offline and reconnect guidance and the existing breadcrumb to Daemons. Continue to identify the host in the runtime wizard and removal confirmation.

Use the kit table for Runtime, Command, Status and Actions. Put `CheckStatus` before the right-aligned edit and removal controls in document order. Keep the existing check button and inspection gestures. Remove its outline and horizontal padding under visible headers. When the table becomes a card list, restore the outline and move the command below the name. Keep the status in the same position for built-in and editable rows.

### Keep runtime IDs separate from display values

Use an exact `piId` comparison for the display label **Built-in**. Apply it in lists, selectors, saved bindings, repair flows, chat snapshots, status names and guidance. Include the display label in agent search alongside existing keys. Use the original runtime ID for selection, state, checks and provider logic. An external `pi` keeps its own name and warnings. Avoid global replacements in identifiers, diagnostics or operator input.

Use **Built-in** in terminal labels and the read-only error. Keep `builtin:pi` where command output, API examples or technical instructions require a usable ID. Retain the Providers page's runtime-independent copy. Give bundled-runtime stories neutral display names while preserving links where possible.

In Basics, show **None** for scratch or the full path for a configured directory. Keep **Host path** as a form choice and as separate context in New chat, the thread and snapshot details per `domain/agent-chats`. A global path-only formatter would remove required context from these views.

### Format each surface at its source

- **Dashboard and kit** — Keep primary values and supporting facts separate through rendering. Use compact wrapping groups for related values, labelled rows for launch metadata, audiences and audit details, and short sentences for guidance. Present sender and queue text separately. Keep error codes distinguishable from messages. Supply concise page titles and accessible names. Allow multiline option detail in `Select` and separate title lines while preserving `showTitle`, option identity, typeahead and disabled states. Keep string-only tooltip hints concise.
- **Terminal** — Pass account, directory and execution mode as fields from `cli.ts` to the wizard. Use the wizard's width-aware rows for review and readable columns for short choices. Remove decorative punctuation before disabled reasons. Format the noninteractive context consistently. Preserve masking, arguments and exact output IDs.
- **Telegram** — Give queue entries and protected review headers short labelled lines in `routes.ts` and `reviews.ts`. In `progress.ts`, use one short phrase per tool call from the existing allowed kind and status values. Use **Tool** and **unknown** for missing fields, for example **Tool status unknown**. Keep the existing conservative capacity of 157 lines per part, with at most 26 characters including the newline per line. This preserves existing page indices for late edits. Test the longest combinations as well as missing fields.

A global character filter could corrupt paths, names and chat content. Check generated copy at its sources, including HTML titles, story setup queries and examples. Preserve the colored status marker and password masking.

## Risks / Trade-offs

- A saved assignment can exist without usable access → show the reservation and its blocking condition separately, including when directory names are unavailable.
- Extra borders and longer metadata can crowd narrow rows → check long fixtures, wrapped controls, focus rings and tooltip targets at desktop and mobile widths.
- Text changes can break accessible queries and Storybook setup → update role-based tests and preview steps in the same change, then reopen each affected story directly.
- A longer status phrase could move a late tool update to the wrong Telegram message → keep the existing page capacity and verify the character budget and edit target across a page boundary.

## Migration Plan

Ship the UI Kit with the gateway and update the daemon CLI through the normal build. No data migration or replay is needed. Rolling back the affected builds restores their previous presentation. Leave existing Telegram deliveries and transcripts intact.
