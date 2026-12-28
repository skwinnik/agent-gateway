# business/channel-registration Specification

## Purpose

Let the designated administrator register independent channel adapters and the chat destinations they represent, without exposing adapter credentials or provider identities in the gateway.

## Requirements

### Requirement: Independent channel registration

The administrator SHALL register each channel separately and SHALL be able to enable or disable it without changing another channel.

#### Scenario: Register and disable

- **WHEN** the administrator registers two channels and disables one
- **THEN** the other remains enabled and retains its own destinations and access settings

### Requirement: Single active channel credential

The administrator SHALL issue or rotate one active credential for each channel. Its secret SHALL be shown only in that operation's result; the old credential SHALL stop working as soon as rotation succeeds.

#### Scenario: Rotate credential

- **WHEN** the administrator rotates a channel credential
- **THEN** the new secret is shown once, later views omit it, and the previous credential cannot use that channel

### Requirement: Opaque chat registration

The administrator SHALL register top-level chat destinations under one channel using opaque names. Registering a chat SHALL grant no agent access by itself.

#### Scenario: Register separate chats

- **WHEN** two chats are registered under different channels with the same opaque chat name
- **THEN** they remain distinct and neither receives an implicit agent grant

#### Scenario: Invalid change

- **WHEN** a requested channel or chat change is invalid or cannot be saved
- **THEN** the prior effective settings remain in force and the administrator sees a neutral failure
