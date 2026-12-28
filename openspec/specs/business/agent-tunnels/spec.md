# business/agent-tunnels Specification

## Purpose

Let enrolled agents explicitly connect and recover from gateway outages while locally owned work continues independently. Technical enforcement is defined in `technical/agent-tunnels`.

## Requirements

### Requirement: Explicit connection

An operator SHALL explicitly choose persistent connectivity using the saved enrollment identity. Offline identity inspection SHALL remain available without contacting the gateway or enrolling again.

#### Scenario: Operator opts in

- **WHEN** an operator starts connectivity for an enabled enrolled agent
- **THEN** the agent connects using its saved identity without a new invitation

#### Scenario: Operator inspects identity

- **WHEN** an operator runs the existing offline identity check
- **THEN** it reports its one-shot result without starting connectivity

### Requirement: Work survives lost connectivity

Loss, replacement or restoration of a gateway connection SHALL NOT cancel, restart or duplicate work already owned by the agent. Temporary gateway unavailability SHALL trigger reconnection while the agent process remains running.

#### Scenario: Gateway outage during work

- **WHEN** the gateway becomes unavailable during locally owned work and later returns
- **THEN** the same work continues and finishes once, and the agent reconnects with the same identity

#### Scenario: Connection is replaced

- **WHEN** another connection supersedes an agent's current connection
- **THEN** locally owned work continues without starting a second execution

### Requirement: Connection does not imply conversation support

A connected agent SHALL NOT be represented as supporting remote conversations, recovery of session state or delivery of notifications solely because connectivity succeeded.

#### Scenario: Transport-only host connects

- **WHEN** a host without a runtime integration establishes connectivity
- **THEN** connection success does not claim that a conversation can be started or recovered
