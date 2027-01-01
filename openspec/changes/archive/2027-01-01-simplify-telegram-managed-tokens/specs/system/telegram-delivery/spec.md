# Spec Delta

## MODIFIED Requirements

### Requirement: Isolate events about registered bots

An update for a registered bot MUST NOT create another registration, replace credentials, grant access or trigger revocation. A changed reported user ID on the stored manager relationship SHALL require operator review before that bot can resume agent work. The gateway MUST NOT assume that an unchanged reported user proves ownership or that Telegram identifies the cause of an update.

#### Scenario: Receive an event after rotation

- **WHEN** the manager observes a known bot with the same reported user after a rotation
- **THEN** the event cannot cause another rotation or revision change, reset polling or interrupt a working conversation
- **AND** a separate rejection of the bot's own credential can trigger automatic synchronization without giving the reported user any rights

#### Scenario: Observe a different user for a linked bot

- **WHEN** an event from its own manager reports a different user ID for a registered bot
- **THEN** the gateway displays a warning, records the observed ID, advances that bot's revision and disables its enabled connections using the existing pause rules
- **AND** reservations and history remain, pending work and approvals cannot proceed, and the new user receives no grants
- **AND** only an explicit enable at a current revision can resume a connection after review, and events from a different manager cannot pause the bot

## ADDED Requirements

### Requirement: Synchronize a rejected managed credential

When Telegram returns 401 for a linked bot's stored token during reader startup, polling or outbound delivery, the gateway SHALL automatically fetch the current credential through the ready immediate manager. Synchronization MUST use `getManagedBotToken` without revocation and meet **Verify and protect bot credentials** in `system/telegram-management-api`. It MUST run independently of explicit rotation.

#### Scenario: Resume after an external token change

- **WHEN** Telegram rejects the saved token during startup verification, webhook inspection or long polling and the manager supplies a valid current token for the same bot
- **THEN** the gateway installs that token once, advances the child's revision and resumes the shared reader while demand remains
- **AND** polling position, receipts, activation times, assignments, eligible history and enabled states survive
- **AND** a bot serving only management or discovery stays idle for ordinary work and no paused connection or pending review is cleared

#### Scenario: Learn of rejection while delivering a reply

- **WHEN** an outgoing request with the current saved credential receives 401 while the poller also reports a rejection
- **THEN** the gateway coalesces the failures into one synchronization attempt for that credential
- **AND** it preserves delivery outcomes without replaying messages, decisions, reactions or agent work as part of synchronization

#### Scenario: Distinguish an authentication failure

- **WHEN** a request times out, is rate limited, reports a conflict or fails without a confirmed 401 for the active saved credential
- **THEN** that failure cannot initiate synchronization or revocation
- **AND** neither a standalone bot's failure, a readiness probe, candidate verification nor a manager event starts this process

#### Scenario: Wait for an unavailable manager

- **WHEN** the affected child needs a credential but the immediate manager is off, starting or unavailable
- **THEN** the gateway reports a safe diagnostic and leaves other accounts and access settings unchanged
- **AND** once the manager is ready, the gateway can resume synchronization automatically if the same need and link remain
- **AND** transient failures respect backoff and Telegram retry delays without a continuous lookup loop

#### Scenario: Reject an unusable or stale result

- **WHEN** the manager returns the rejected value, the identity differs, verification or storage fails, or authority changes before installation
- **THEN** synchronization cannot install that result, clear a review, expose a token or cause another immediate lookup of the rejected credential
- **AND** the gateway discards stale failures and completions after replacement, removal, lost demand or a changed relationship
- **AND** a concurrent successful rotation wins over attempts to synchronize the superseded credential
