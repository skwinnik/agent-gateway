# Tasks

## 1. Storage and cryptographic foundation

- [x] 1.1 Extend `packages/process-storage` with exact gateway and Agent Host v2 schemas, role-specific v1-to-v2 atomic migration, nonmutating v1/v2 status and unchanged Telegram v1; verify adjacent tests for wrong role/schema, protected files, WAL/FULL, interrupted migration and restart recovery with real process reopen.
- [x] 1.2 Implement typed synchronous gateway registry operations for defaults, 100 active links, 1,000 agents, issue-once verifier storage, revoke, list and disable state; verify adjacent tests for bounds, a full list within 128 KiB, expiry, races, rollback, commit-before-response and lost-ACK reopen. Use no async transaction callback.
- [x] 1.3 Add exact, reviewed PKIjs 4.0.1 and ASN1js 4.1.0 pins under the 1440-minute release-age rule with no exclusions; verify frozen install and lockfile integrity in isolated CI or locally before activating the dependencies.
- [x] 1.4 Implement the dedicated issuer, P-256 CSR proof validation, constrained client certificate issuance and output revalidation with Node WebCrypto and typed crypto boundaries; verify adjacent positive and negative tests for malformed DER/PEM, wrong curve, invalid proof, unwanted extensions, issuer constraints, EKU/SAN/SPKI mismatch and expiry using synthetic keys.

## 2. Gateway ingress and administrative API

- [x] 2.1 Add `GATEWAY_AGENT_ORIGIN` parsing and startup gating separate from the admin Host, keeping diskless and unconfigured behavior; verify real-process tests for missing, partial, equal, malformed and valid origins, offline commands and raw Host/forwarded-header substitution.
- [x] 2.2 Implement exact `POST /api/agent/register` with strict bounded JSON, TLS-origin contract, deadline/concurrency limits and async-then-atomic consume; verify real-process concurrent one-use, expiry/revocation during async work, lost response, restart, size and slow-client negatives without redirects or secret-bearing logs.
- [x] 2.3 Implement the five exact registry admin routes and strict response shapes behind per-request Access verification and exact Origin mutation checks; verify real-process tests for valid assertion, absent/duplicate/wrong Origin, expired assertion, unknown path/method/query, wrong Host, invalid JSON, capacity and storage failure. Confirm status still has exactly two fields and probes remain public at the gateway.
- [x] 2.4 Exercise shutdown and fault cleanup during pending Access, CSR, registration and store work in diskless and configured modes; verify SIGINT/SIGTERM, disconnect, timer and socket cleanup in real-process tests with no later response or unhandled rejection.

## 3. Host and independent client

- [x] 3.1 Add Agent Host hidden-input `connect --state-dir` flow and protected durable P-256 key creation before POST; verify with a pseudo-terminal test that argv, output and logs contain no token or private key, and that failures leave an explicit recoverable local state.
- [x] 3.2 Implement strict link parsing, native TLS verification, no-redirect registration POST, response chain/ID/SPKI checks and issuer pinning; verify local HTTPS fixture tests for success, wrong origin, redirect, malformed response, certificate mismatch, deadline, lost ACK and same-ID offline `start --state-dir` without a new key or POST.
- [x] 3.3 Add an independent native-client interoperability fixture using its own P-256 key and CSR rather than Agent Host modules; verify enrollment and certificate identity against the packed or source gateway with synthetic TLS and no external service.

## 4. Protected React experience and reader guidance

- [x] 4.1 Extend only the protected `packages/admin-ui` React entry with registry list, defaults, issue-once link, revoke and disable/re-enable controls plus bounded typed client and cancellation; verify adjacent `vite-plus/test` Testing Library/user-event tests for accessible keyboard flows, offline/disabled display, volatile secret clearing, stale response suppression and neutral errors.
- [x] 4.2 Run real desktop/mobile browser tests through a local assertion-injecting proxy with synthetic Access keys; verify valid registry interactions, wrong/expired Access, missing/wrong Origin, one-time link disappearance, no browser token storage or cross-origin requests, and unchanged standalone dev/preview network and keyboard behavior.
- [x] 4.3 Use the `write-public-docs` skill to update the relevant `public-docs/` administrator, guide and reference sections for configured origin, 15-minute default and 1–60 range, one-use/lost-ACK behavior, host connect and native wire contract; verify every command and response against implementation and local fixtures with synthetic data, and label any future tunnel/event steps as unavailable.

## 5. Exact artifact and integration acceptance

- [x] 5.1 Update the gateway bundle and `devops/package.sh` expected-manifest/notices checks for PKIjs and ASN1js without changing the three workspace devDependencies, pinned jose 6.3.1, absent runtime dependency groups, two regular tar members or two-file scratch context; verify actual accepted-package positive and negative metadata/member tests including duplicate keys, links, altered pins and missing notices.
- [x] 5.2 Verify the actual accepted package in isolation with synthetic Access keys and TLS registration: public probes, exact admin routes, CSRF, one-use enrollment, restart, disabled listing and unknown-route denials; run `pnpm check`, `pnpm test`, `pnpm build` and `pnpm exec openspec validate gateway-registry-enrollment --strict` locally or in isolated pre-merge CI.
