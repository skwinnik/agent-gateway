# Spec Delta

## Purpose

Let agents reliably hand significant events to the gateway while operators can see pending, blocked and rejected work independently of conversation connectivity.

## ADDED Requirements

### Requirement: Durable responsibility transfer

An agent SHALL retain each significant event until the gateway confirms durable responsibility for that event. A receipt SHALL mean stored for later processing, not delivered to a person, executed work or a resolved decision. Technical behavior is defined in `technical/agent-event-delivery`.

#### Scenario: Receipt is lost

- **WHEN** the gateway stores an event but the agent does not receive its receipt
- **THEN** the agent can retry and recover the same acceptance without creating a second event
- **AND** neither side reports delivery to a person or approval of work

### Requirement: Independent ordered recovery

Agents SHALL retain significant events through conversation disconnection and process restart, and transfer them in their recorded order. Temporary failure SHALL retain the current event and later events until transfer can continue.

#### Scenario: Alert changes while disconnected

- **WHEN** an alert is raised and cleared while the conversation connection is unavailable
- **THEN** both significant changes remain transferable in order, even if current conversation state no longer shows the alert

#### Scenario: Restart during transfer

- **WHEN** either process restarts with a transfer outcome uncertain
- **THEN** it recovers saved progress without requiring a conversation connection or repeating local work

### Requirement: Visible blocked and rejected work

An operator SHALL be able to inspect backlog, delay, capacity, credential pause and permanent rejection locally. A permanently rejected event SHALL remain inspectable while later events can progress. Capacity pressure SHALL stop new capture before saved work is lost.

#### Scenario: Rejected event and later work

- **WHEN** the gateway definitively rejects a particular invalid or conflicting event
- **THEN** the agent retains its rejection for operator review and can transfer later events
- **AND** uncertain failures cannot silently discard events

#### Scenario: Local persistence fails

- **WHEN** a significant fact cannot be saved with its pending event
- **THEN** the producer receives a failure instead of confirmation and cannot claim that fact was durably captured

### Requirement: Events convey information only

Only the enrolled sender identity SHALL own an accepted event. Event content SHALL NOT select another sender, a delivery destination, access permissions or approval authority. A request event SHALL NOT itself authorize an answer or execution.

#### Scenario: Reported request without a live conversation

- **WHEN** an enrolled agent reports a request while its conversation is unavailable
- **THEN** the gateway can store the report without treating it as permission to act or evidence that the request remains answerable
