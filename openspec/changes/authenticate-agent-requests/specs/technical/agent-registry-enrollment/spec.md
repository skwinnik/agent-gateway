# Spec Delta

## MODIFIED Requirements

### Requirement: Explicit separate agent origin

Registration and signed agent requests SHALL be enabled only with `GATEWAY_AGENT_ORIGIN` set to a canonical HTTPS DNS origin without a port, complete administrative configuration and a configured writable gateway store. The origin SHALL differ from the administrative Host. Exact agent requests SHALL match its raw Host without forwarded-header trust.

#### Scenario: Missing or invalid ingress configuration

- **WHEN** the origin is absent
- **THEN** registration remains 404 and existing diskless, unconfigured and offline commands retain their prior behavior

#### Scenario: Explicit origin cannot be served

- **WHEN** the origin is malformed, equal to the admin host, lacks complete admin configuration, or lacks a configured writable store
- **THEN** serving fails before listen without falling back to diskless registration

#### Scenario: Origin mismatch

- **WHEN** a request targets registration with a mismatched or duplicate Host or a forwarded host substitution
- **THEN** no token is consumed and no registration information is disclosed

#### Scenario: Signed routes share the configured origin

- **WHEN** a signed agent request targets the configured origin while registry storage is writable
- **THEN** only the exact signed route enters agent authentication, independently of administrative Access verification

#### Scenario: Missing signed ingress configuration

- **WHEN** agent origin configuration is absent or invalid, or the writable gateway store is unavailable
- **THEN** signed agent routes grant no access; invalid explicit configuration fails before listen and unconfigured serving remains diskless

### Requirement: Scope of enrolled credentials

Enrollment SHALL establish a durable ID, P-256 key binding and constrained client certificate. Those credentials SHALL be eligible for the separate signed-request authentication contract in `technical/agent-request-authentication`; possession alone SHALL authorize no request or operation. Registration SHALL remain a distinct endpoint and SHALL NOT require a request signature.

#### Scenario: Credential used on later endpoints

- **WHEN** an enrolled client requests a tunnel or event route before the corresponding operation exists
- **THEN** possession of its enrollment credential alone grants no route authority; unsigned or invalid requests fail and valid fresh signed requests receive no upgrade, event acceptance or receipt

#### Scenario: Proof on later endpoints

- **WHEN** an enabled enrolled client sends a valid fresh signed request to an exact later agent route
- **THEN** authentication may identify it, but no tunnel upgrade, event acceptance or receipt follows until those operations exist

#### Scenario: Certificate without proof

- **WHEN** a client presents only its enrolled ID or certificate on a later agent route
- **THEN** it gains no request authority
