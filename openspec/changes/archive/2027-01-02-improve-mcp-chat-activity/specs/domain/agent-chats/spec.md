# Spec Delta

## ADDED Requirements

### Requirement: Show MCP calls as agent activity

In Web and Telegram threads in Chats, each Gateway MCP call SHALL appear on the left with the agent at its position in the conversation. A named row MUST show only the server name, exact remote tool name and current status from `system/turn-api`. The values MUST use spacing without a middle dot or other separator. Rows MUST be read-only and offer no expansion.

#### Scenario: An agent calls the same tool twice before replying

- **WHEN** an agent makes two calls to `craft_write` on `craft` before sending its first text
- **THEN** the user message stays on the right and two separate rows appear on the left before the reply in call order
- **AND** each status updates in its own row without duplicating a call or moving it under the reply

#### Scenario: A call needs review

- **WHEN** an MCP call awaits a decision in Chats
- **THEN** the activity row shows the names and a pending status while the separate permission request retains the safe arguments and one-time choices
- **AND** after resolution the row shows the outcome without arguments, results or permission controls

#### Scenario: A turn ends without an assistant message

- **WHEN** the agent calls a tool and the turn ends without assistant text
- **THEN** the call remains on the left before the turn outcome without creating an empty assistant message
- **AND** an unknown outcome is distinguishable from a failed, declined or completed call

#### Scenario: Inspect a long name on a phone

- **WHEN** the operator reopens a thread with long server and tool names at mobile width
- **THEN** the three values wrap within the thread and remain readable without scrolling the page horizontally
- **AND** supplied punctuation stays intact and the interface adds no separator to visible or accessible text

#### Scenario: Review activity without names

- **WHEN** a call has no recorded identity
- **THEN** Chats shows the existing generic MCP activity and available status on the left without guessing either name
