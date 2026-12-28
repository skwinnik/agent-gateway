# Tasks

## 1. Gateway v4 storage

- [x] 1.1 Add gateway-only v4 channel, chat, grant and topic schema with exact role/version/row validation; verify adjacent process-storage tests reject foreign or malformed rows and preserve Agent Host and Telegram schemas.
- [x] 1.2 Implement atomic v3-to-v4 migration after existing gateway v1-to-v2 and v2-to-v3 paths; verify local migration, interrupted migration, non-mutating status, identity preservation and validated reopen tests for v1–v4 fixtures.
- [x] 1.3 Add typed synchronous channel operations with count and 8 MiB limits and commit-before-success semantics; verify adjacent transaction, capacity, crash/reopen and uncertain-ACK tests, including no partial grant or credential writes.

## 2. Current policy boundary

- [x] 2.1 Implement channel creation, enable state and one-time 32-byte bearer rotation with verifier-only persistence; verify policy tests show immediate old-token rejection, lost-response recovery by new rotation and independent channels.
- [x] 2.2 Implement top-level chat registration and atomic whole-list grant replacement against current enabled agents, including eligibility and grant incarnations; verify boundary tests for empty/missing grants, invalid lists, agent disable/re-enable, capacity and isolation across chats and channels.
- [x] 2.3 Implement fixed same-channel topic mapping and current access check with immutable internal scope and `isCurrent`; verify real policy-boundary tests for conflicting/stale reports, revocation of active and pending scopes, revoke/regrant nonresurrection, and unaffected independent scopes.

## 3. Exact HTTP boundaries

- [x] 3.1 Add `GATEWAY_CHANNEL_HOST` validation and exact adapter route dispatch on its separate Host; verify real process tests for absent/invalid configuration, Host ambiguity, route variants, disabled/rotated bearer, bounded bodies and concurrency, and no administrative key retrieval from adapter requests.
- [x] 3.2 Add the named Access-protected channel and chat admin operations using typed store methods and same-origin POST checks; verify source HTTP tests for exact routes and JSON, repeated Access verification, neutral denials, one-time bearer exposure, transaction failures and no direct SQL in transport. Page 100 maximum-length chat IDs with 64 agents each through the 128 KiB limit; verify complete grants, advancing cursors, no duplicates or omissions and a null final cursor.
- [ ] 3.3 Extend source and isolated accepted-package fixtures to prove public probes, enrollment, signed attempts and offline commands still behave as before; verify actual packed entry tests with synthetic admin assertions and adapter bearer, without provider traffic or new package members.

## 4. Protected registry experience

- [x] 4.1 Add a minimal channel/chat panel to the existing protected `packages/admin-ui` React entry and typed same-origin client/lifecycle; verify adjacent TSX tests for create, state toggle, rotation, paging, allowlist replacement, exact response validation and one-time secret clearing.
- [ ] 4.2 Exercise the real protected page with synthetic browser and keyboard fixtures for focus, responsive layout, hide/pagehide/pageshow/history return, superseded or delayed responses, denial and unmount cleanup; verify standalone gateway-admin still makes no privileged API requests.
- [ ] 4.3 Use the `write-public-docs` skill to update affected `public-docs/` administrator and integration guidance with synthetic identifiers and clear planned-versus-available language; verify the documented local steps and boundaries against the implementation and tests before merge.

## 5. Pre-merge integration

- [ ] 5.1 Run `pnpm check`, `pnpm test` and `pnpm build` from the root with the local Vite+ toolchain; verify all relevant source and browser suites pass, then run the repository's actual packed-gateway acceptance locally and verify its two-member package, three workspace devDependencies and pinned `jose` remain intact.
- [ ] 5.2 Review the diff for scope, synthetic fixtures, no provider identifiers/secrets and no later SSE, jobs, session/API, Telegram, tunnels, bindings or routing implementation; verify `pnpm exec openspec validate register-channel-access --strict` before merge.
