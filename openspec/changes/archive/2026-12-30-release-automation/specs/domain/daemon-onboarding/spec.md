# Spec Delta

## ADDED Requirements

### Requirement: Pin the daemon version in onboarding commands

For both `create` and `reconnect`, the gateway SHALL return a copyable `npx -y @agent-gateway/daemon@<version>` command for the requested `run` or `setup` mode. The exact version MUST be the running gateway server's product version from `system/release-distribution`, including any canary suffix. Issuing the command MUST NOT update an installed daemon or require equal versions for existing connections.

#### Scenario: Provision against an older stable gateway

- **WHEN** an operator uses a newer admin CLI to request `create` in `run` mode from a gateway serving version `0.2.3`
- **THEN** the command starts with `npx -y @agent-gateway/daemon@0.2.3 run` even if `latest` points elsewhere
- **AND** it preserves shell quoting for the public WSS URL and the single-use token

#### Scenario: Replace credentials on a canary installation

- **WHEN** a gateway serving `0.2.4-canary.42` issues a `reconnect` command for `setup` and the canary channel later advances
- **THEN** the copied command still selects `@agent-gateway/daemon@0.2.4-canary.42` for the same daemon record
- **AND** it contains neither a permanent key nor host-supplied headers
