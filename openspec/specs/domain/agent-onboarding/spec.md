# domain/agent-onboarding Specification

## Purpose

Let an operator add an agent to a specific host and verify ACP compatibility from a terminal or the gateway dashboard.

## Requirements

### Requirement: Configure the same agents locally and remotely

The daemon CLI and dashboard SHALL offer equivalent ways to list, add, replace, check and remove agents for one daemon account. The CLI MUST work before enrollment and while the gateway is unreachable. The dashboard MUST target the selected daemon by ID through `system/agent-management-api` and show when remote operations are unavailable.

#### Scenario: Prepare a host before enrollment

- **WHEN** an operator runs `agent-gateway-daemon agents configure` on a host without a gateway binding and adds an agent
- **THEN** `agents list` shows the saved ID and the operator can use `agents check <id>` without starting a service
- **AND** after enrollment the same agent appears in that daemon's Agents view

#### Scenario: Manage two similarly named hosts

- **WHEN** the operator opens Agents for one of two online daemons with the same display name and adds a program
- **THEN** the view identifies the chosen host and only its configuration changes
- **AND** the next local list on that host shows the change without restarting the daemon

#### Scenario: Host unavailable

- **WHEN** a selected daemon is pending, offline or lacks agent management support
- **THEN** the dashboard explains that state and disables remote actions
- **AND** it offers a fresh read when a capable daemon connects without queuing a pending change

### Requirement: Choose how to add an agent

Both wizards SHALL offer detected programs, the official ACP Registry and a custom command. Operators MUST be able to review the intended ID and launch source, including any download and missing prerequisite, before explicitly choosing to add and check an agent. Cancelling before confirmation MUST leave the host configuration unchanged and run no program.

#### Scenario: Choose a detected program

- **WHEN** the operator rescans a host with an installed ACP executable and a CLI that needs an adapter
- **THEN** the wizard identifies the executable and separately offers the relevant adapter for the CLI
- **AND** neither result is reported as verified by discovery alone

#### Scenario: Add from the Registry on a fresh host

- **WHEN** the operator selects an agent without a corresponding local installation
- **THEN** the wizard offers the distributions and host support described in `system/agent-discovery`
- **AND** it shows the selected version and distribution before requesting confirmation

#### Scenario: Add a private agent

- **WHEN** a program has no Registry entry or detection rule
- **THEN** the operator can supply an ID, executable, individual arguments and optional environment entries in either wizard

### Requirement: Keep the selected configuration after a successful check

A confirmed addition or replacement SHALL save the reviewed definition only after the check in `system/acp-connection` succeeds. Reusing an existing ID MUST require an explicit replacement. Removing an ID MUST remove only that configuration and leave installed software and other IDs intact.

#### Scenario: Change one profile safely

- **WHEN** the operator configures two IDs for one program with different arguments and a replacement for the first fails to initialize
- **THEN** both previous definitions remain usable and the operator sees the failed check
- **AND** removing the first with `agents remove <id>` or the dashboard preserves the other

### Requirement: Distinguish compatibility from connectivity and provider access

Both interfaces SHALL distinguish configured entries from successful and failed checks. A successful check MUST indicate ACP v1 compatibility only. Agent results MUST leave daemon availability governed by `domain/daemon-onboarding`.

#### Scenario: Check an agent without provider credentials

- **WHEN** an agent completes initialization and offers sign-in methods
- **THEN** the operator sees a successful ACP v1 check without any claim about account status or model access

#### Scenario: Check several configured agents

- **WHEN** one program fails and another succeeds during `agents check` or the equivalent dashboard action
- **THEN** the operator sees a separate outcome for each ID and the host remains online
