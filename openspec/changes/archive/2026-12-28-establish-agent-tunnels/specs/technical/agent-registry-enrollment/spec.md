# Spec Delta

## MODIFIED Requirements

### Requirement: Disable and restart persistence

Agent rows, invitation state, default lifetime, issuer state and disabled flags SHALL survive validated gateway restart. Committed disable SHALL immediately revoke the current tunnel and later authentication eligibility; failed transactions SHALL NOT revoke. Re-enable SHALL restore eligibility without changing ID or key. Revocation SHALL occur independently of administrative response delivery and SHALL NOT cancel local execution.

#### Scenario: Disable and reopen

- **WHEN** a registered agent is disabled and the store is reopened
- **THEN** it remains listed as disabled and the same ID and public key remain bound

#### Scenario: Commit followed by response loss

- **WHEN** disable commits and the admin response is lost, cancelled or no longer authorized for delivery
- **THEN** current tunnel authority is removed immediately and its socket closes with code 4003, forcibly within two seconds
- **AND** local work remains running and a failed disable commit leaves the current tunnel eligible

#### Scenario: Disable races admission

- **WHEN** disable commits while upgrade verification is pending
- **THEN** final eligibility checks reject installation; if installation occurred first, committed disable revokes it
- **AND** re-enable requires a newly signed connection rather than resurrecting the closed one

### Requirement: Scope of enrolled credentials

Enrollment SHALL establish a durable ID, P-256 key binding and constrained client certificate. Those credentials SHALL be eligible for the separate signed-request authentication contract in `technical/agent-request-authentication`; possession alone SHALL authorize no request or operation. Registration SHALL remain a distinct endpoint and SHALL NOT require a request signature.

#### Scenario: Credential used on later endpoints

- **WHEN** an enrolled client requests a tunnel or event route
- **THEN** possession of its enrollment credential alone grants no route authority; unsigned or invalid requests fail, valid fresh signed upgrades follow `technical/agent-tunnels`, and events remain unsupported without acceptance or receipt

#### Scenario: Proof on later endpoints

- **WHEN** an enabled enrolled client sends a valid fresh signed request to an exact later agent route
- **THEN** authentication identifies it, tunnel establishment requires the separate transport checks, and event requests receive no acceptance or receipt

#### Scenario: Certificate without proof

- **WHEN** a client presents only its enrolled ID or certificate on a later agent route
- **THEN** it gains no request authority
