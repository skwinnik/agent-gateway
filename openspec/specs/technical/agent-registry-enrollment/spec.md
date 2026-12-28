# technical/agent-registry-enrollment Specification

## Purpose

Define the finite administrative registry and agent enrollment protocols, durable identity state, certificate boundaries and failure behavior needed for independent hosts and native clients. This implements `business/agent-registry` without adding tunnel or event transport.

## Requirements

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

### Requirement: Protected finite registry API

Only exact same-origin administrative registry endpoints SHALL be served under the existing Access assertion gate. Mutations SHALL also require an exact same-origin CSRF check; the gateway SHALL use no ambient browser cookie or forwarded origin as authorization.

#### Scenario: Authenticated management

- **WHEN** a current administrator uses an exact registry route with a matching Origin on a mutation
- **THEN** the gateway validates the request and returns only the named operation's bounded response with no-store

#### Scenario: Cross-origin or unknown route

- **WHEN** Origin is missing, duplicated, null or mismatched on a mutation, or the method/path/query differs from the allowlist
- **THEN** no mutation occurs; unknown routes remain empty 404 before key retrieval

### Requirement: Bounded enrollment defaults and invitation

The registry SHALL default new links to 15 minutes and accept an administrator-selected integer lifetime from 1 through 60 minutes. Issue SHALL create a cryptographically random, single-use token; only its verifier SHALL persist, and only issue response SHALL contain the token or link.

#### Scenario: Issue, list and revoke

- **WHEN** a link is issued, listed, revoked or expires
- **THEN** issue returns its secret once, subsequent reads return only nonsecret metadata, and revoked or expired links cannot enroll

#### Scenario: Invalid policy or capacity

- **WHEN** a lifetime is outside the range, request exceeds a bound, or link capacity is full
- **THEN** the existing policy and registry remain unchanged and a bounded neutral error is returned

### Requirement: Certificate request and dedicated issuer

Registration SHALL accept one bounded P-256 certificate signing request with valid proof of possession and supported algorithms. A dedicated issuer SHALL sign a constrained client certificate for the assigned ID and verified public key; the gateway SHALL validate issuer, validity, purpose, ID binding and key before accepting the certificate as registration state.

#### Scenario: Valid request

- **WHEN** a fresh link and valid P-256 request are submitted
- **THEN** the response contains the assigned ID and client certificate chain, while the private key stays with the agent

#### Scenario: Malformed or unsuitable request

- **WHEN** the request is malformed, oversized, uses another key or signature algorithm, fails proof of possession, or asks for unsupported extensions
- **THEN** no identity is created and the link remains unconsumed

### Requirement: Atomic one-use assignment

After asynchronous proof and certificate work, the gateway SHALL recheck token state and expiry and atomically consume the token with assignment of one stable ID bound to the proven public key. An absent acknowledgement SHALL never permit another assignment with that token.

#### Scenario: Concurrent uses and expiry during work

- **WHEN** concurrent registrations present one token, or validation finishes after expiry or revocation
- **THEN** at most one complete identity commits and all other attempts fail without an ID

#### Scenario: Commit succeeds but acknowledgement is lost

- **WHEN** the transaction commits and the response is lost or the gateway crashes before replying
- **THEN** the link remains spent after restart; the client must obtain a new link rather than recover or duplicate the certificate through the old token

### Requirement: Bounded registration transport and capacity

Registration SHALL accept only the exact HTTPS POST target with bounded body, concurrency, processing time and registry capacity. It SHALL not follow redirects, trust proxy headers, log secrets or expose enrollment token, request body, key material or certificate details in denials.

#### Scenario: Flood or slow request

- **WHEN** the request exceeds size, concurrency, duration or configured registry limits
- **THEN** it fails within a finite deadline without consuming a valid token or exhausting normal administrative verification

### Requirement: Local Agent Host identity

The Agent Host SHALL generate and durably persist its own P-256 private key before posting enrollment, then store the verified gateway origin, assigned ID and validated certificate after success. Restart SHALL use that identity and SHALL never generate a replacement silently. The link SHALL enter through hidden input, never process arguments, logs or persistent token storage.

#### Scenario: Enrollment and restart

- **WHEN** a host enrolls and starts again from its protected local store
- **THEN** its private key remains local, the same assigned ID is available, and no new enrollment request is made

#### Scenario: Lost response or local failure

- **WHEN** a request fails, redirects, times out, or the host cannot durably save the result
- **THEN** it does not claim enrollment success or assume the link remains usable; it retains protected local state for explicit reconciliation

### Requirement: Native client interoperability

The enrollment wire contract SHALL be documented and testable without importing Agent Host code. An independent native client SHALL be able to submit a standards-compatible CSR and receive a usable ID and certificate.

#### Scenario: Independent client

- **WHEN** a separate client creates its own P-256 key and valid CSR, then submits a fresh token
- **THEN** it receives a certificate whose public key and assigned ID match the submitted proof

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
