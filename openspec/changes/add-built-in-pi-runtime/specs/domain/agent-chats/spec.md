# Spec Delta

## ADDED Requirements

### Requirement: Keep the original instructions for the life of a chat

Each Web and Telegram conversation SHALL retain the instruction text and selected mode, including absence, from its creation. Changes or clearing on the agent MUST affect only newly created conversations. Existing conversations from before this feature MUST retain no Gateway instructions. Instructions MUST stay out of user messages, titles, previews, visible history and chat details.

#### Scenario: Edit before sending the first message

- **WHEN** a Web chat is created with Append and the agent switches to Replace with new text before its first message
- **THEN** the original chat uses the old text and Append while a new chat uses the new text and Replace
- **AND** the first chat remains writable without an environment change or a new notice

#### Scenario: Restore or replace a session in the same chat

- **WHEN** the operator clears the agent's instructions and then resumes, loads or confirms a fresh context for an earlier conversation
- **THEN** delivery follows `system/acp-sessions` using that chat's original instructions
- **AND** the next newly created conversation receives no instructions

#### Scenario: Start a new Telegram conversation

- **WHEN** the operator edits instructions during a Telegram conversation with queued work
- **THEN** existing and queued turns keep the original instructions
- **AND** after an accepted `/new` the next admitted message starts a conversation with the updated instructions
