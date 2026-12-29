# Spec Delta

## MODIFIED Requirements

### Requirement: Self-contained exact package acceptance

The single Node 24 ESM gateway SHALL embed protected assets, administrative and agent verifiers, jose MIT notice and all required React, PKIjs, ASN1js, request-signature-library, WebSocket-library and third-party notices. Packed metadata SHALL match the source after exactly three workspace devDependency rewrites with jose unchanged. Accept only two regular archive members and the existing two-file context. Validation SHALL reject wrong types, duplicate keys and unexpected fields.

#### Scenario: Real package and negative metadata

- **WHEN** actual packed output is validated by devops/package.sh and run without checkout or installed packages
- **THEN** all protected resources, registry operations, status, probes and offline commands work; workspace devDependencies are exactly gateway-probes, process-storage and admin-ui, jose remains exactly 6.3.1, and dependencies/optionalDependencies/peerDependencies remain absent
- **AND** only package/package.json and package/dist/index.mjs are regular members, scratch contains only index.mjs and stamped Dockerfile, and missing/extra/duplicate/linked members, altered jose, dependency drift or unexpected metadata fail normally and with Python optimization
- **AND** the isolated accepted bundle includes the required notices without extra members and serves the protected page without workspace dependencies

#### Scenario: Packed agent authentication

- **WHEN** the actual accepted two-member gateway package runs isolated with synthetic configured agent origin and registry storage
- **THEN** exact signed agent requests receive the same bounded authentication outcomes as source serving, with successful valid tunnel upgrades and AHP initialization/ping while events commit before receipt and identical retries return the original receipt under `technical/agent-event-delivery`, without adding archive members or runtime dependency resolution

#### Scenario: Packaged live revocation

- **WHEN** an authorized administrative disable commits while the accepted package has a live tunnel
- **THEN** that tunnel closes even if the response is cancelled after commit, and protected routes still independently require current human authorization

#### Scenario: Event intake retains administrative separation

- **WHEN** accepted-package event delivery runs with synthetic gateway v5 state and the agent origin
- **THEN** events require agent proof without administrative key retrieval, protected resources still require current human authorization, and event status is an offline command without expanding administrative response shapes
- **AND** local event acceptance and inherited administrative/browser fixtures pass without external services or publication
