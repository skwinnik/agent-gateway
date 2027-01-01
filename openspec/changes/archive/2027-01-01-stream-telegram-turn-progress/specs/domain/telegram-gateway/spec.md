# Spec Delta

## ADDED Requirements

### Requirement: Follow an agent's work in Telegram

Participants SHALL see replies and tool activity in order while the agent works. Each distinct assistant reply MUST have its own message that grows in place. Consecutive tool calls SHALL share one updating message with one line per call, subject to the length limits in `system/telegram-delivery`. Finishing a turn MUST leave its messages in place without repeating the answer.

#### Scenario: See two replies around two tools

- **WHEN** an agent writes a short progress note, starts two calls, then writes a short final answer
- **THEN** the note is visible while work continues and the tool message appears before the final answer
- **AND** the conversation ends with exactly three bot messages in that order, with two lines in the middle message

#### Scenario: Follow one response as it grows

- **WHEN** the agent writes part of a reply, continues writing it and later starts a distinct reply without a tool in between
- **THEN** the participant sees the partial text before completion and the same message grows to contain the full first reply
- **AND** the second reply starts separately even if the texts contain no intervening whitespace

#### Scenario: Follow another series of calls

- **WHEN** a new call starts after an intervening reply and a call from the first series finishes late
- **THEN** the new call appears below the intervening reply in a new tool message
- **AND** the late result updates its original line without moving or duplicating the call

### Requirement: Limit tool progress to the action and status

In private chats, groups and topics each progress line MUST show only the action type and current status. The bot MUST exclude tool titles, identifiers, commands, arguments, paths, output and permission details from these lines. Progress MUST leave the separate review flow under **Authorize decisions independently of steering** unchanged.

#### Scenario: See two calls of the same type

- **WHEN** two execution calls with different commands finish in reverse order
- **THEN** both appear in start order, each on its own line, and only the corresponding status changes at each completion
- **AND** even an authorized reviewer sees only the type and status in ordinary progress messages

#### Scenario: Receive incomplete tool information

- **WHEN** an agent supplies a title but omits the action type and status
- **THEN** the line reads `Tool · unknown`
- **AND** a later update can supply either field without clearing the other or inferring success from the end of the turn

### Requirement: Indicate active work in Telegram

The bot SHALL request Telegram's typing indicator while preparing or running a request, including time spent executing tools. It MUST pause the indicator while waiting for permission, a fresh-context decision or reconnection. A waiting request in the queue MUST NOT trigger typing.

#### Scenario: Wait through a long tool call

- **WHEN** a request starts and a tool continues running after the bot posts a progress update
- **THEN** the bot keeps indicating activity in the same conversation even if no more text arrives for a while

#### Scenario: Pause and resume

- **WHEN** a request pauses for review or loses its live connection
- **THEN** the bot stops refreshing the indicator and resumes only when active work continues
- **AND** cancellation, completion, failure or an unknown outcome ends refreshes for that request even with waiting messages in the queue
