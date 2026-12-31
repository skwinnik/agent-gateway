# Spec Delta

## MODIFIED Requirements

### Requirement: Start independent Web chats

The New chat dialog SHALL ask only for an available agent and show its environment for identification. The gateway MUST assign Web as the source, without a channel selector, and give every chat its own history. New chat MUST offer no external channel setup or synthetic external conversations. Configure Telegram separately under `domain/telegram-gateway`.

#### Scenario: Start twice with the same agent

- **WHEN** an operator creates two chats with the same agent
- **THEN** both appear with source Web and distinct IDs
- **AND** messages sent to the first never appear in the second, including after a gateway restart

#### Scenario: No eligible agents exist

- **WHEN** the operator tries to start a chat without an available agent
- **THEN** the dashboard explains how to create or repair an agent and creates no conversation

#### Scenario: Enable a bot

- **WHEN** an operator enables a bot and opens New chat
- **THEN** the dialog still creates only Web chats, and enabling the bot alone creates no history or agent session

### Requirement: Restrict message submission in the dashboard

The dashboard SHALL allow sending only in active Web chats. For a permanently read-only Web chat under `domain/gateway-agents`, the thread MUST replace the composer with the reason and offer a new chat when the agent is available. Other sources MUST allow audit only, except for the Telegram controls below. Telegram MUST never have a Web composer.

#### Scenario: Review an older environment

- **WHEN** an operator opens a chat made read-only by an environment change
- **THEN** the original messages remain visible with the explanation and no send control
- **AND** starting a new chat with the rebound agent leaves the old conversation untouched

#### Scenario: Inspect a conversation from another source

- **WHEN** the dashboard displays a conversation whose source is not Web
- **THEN** history is visible without a composer even if the conversation is active

#### Scenario: Inspect a Telegram topic

- **WHEN** an operator opens a Telegram conversation from the Read-only list or its direct link
- **THEN** the thread identifies the bot, chat, topic, active or retired route, agent, request authors and the outcomes of queued and steering inputs
- **AND** it distinguishes disabled Web input from a permanent lock or inactive Telegram route

## ADDED Requirements

### Requirement: Review Telegram work from Chats

Operators SHALL be able to review live Telegram work, answer tool permissions, confirm or decline fresh context, stop active work, remove waiting messages and resume an eligible paused queue in Chats. These controls MUST follow `system/turn-api` and identify the affected conversation and request. Telegram access, steering and approval settings MUST NOT remove these dashboard controls.

#### Scenario: Decide while Telegram review is restricted

- **WHEN** **Who can approve in Telegram** is **Nobody** or the selected reviewer list is empty, and the agent requests permission
- **THEN** the operator sees the full safe details and options with their scopes and can select one without any preselected approval
- **AND** a resolution made elsewhere or expiry removes the action on refresh or live update

#### Scenario: Review an interrupted conversation

- **WHEN** a Telegram turn needs fresh context or its queue is paused
- **THEN** the operator can review what will be sent and explicitly continue or decline the pending work
- **AND** a retired or permanently locked route retains its original history and offers no controls that could start work
