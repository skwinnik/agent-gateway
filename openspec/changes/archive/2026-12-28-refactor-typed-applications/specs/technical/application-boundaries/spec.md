# Spec Delta

## ADDED Requirements

### Requirement: Strict typed workspace coverage

All four applications and the three shared packages SHALL use strict TypeScript ESM for sources, Vite/build/test configurations and adjacent TS(X) tests. Handwritten JavaScript alternatives, `any`, unsafe casts, non-null assertions as proof, permissive stubs, checking exclusions and type or lint suppressions SHALL NOT be used.

#### Scenario: Check real errors

- **WHEN** representative type errors are introduced separately into application source, shared source, adjacent tests and configurations
- **THEN** root `pnpm check` rejects each error and passes after correction without weakening coverage

### Requirement: Explicit checked boundaries

Exports and nontrivial inputs/results SHALL have explicit types. Untrusted values SHALL enter as unknowns and undergo runtime narrowing before use. Typed transaction capabilities SHALL preserve operation argument and result relationships.

#### Scenario: Validate boundary data

- **WHEN** JSON, SQLite rows, HTTP/DNS callbacks, cancellation state or transaction operations cross boundaries
- **THEN** invalid values are rejected and valid values retain precise types without unsafe assertions

### Requirement: Direct source and independent builds

Node applications SHALL run directly from erasable TypeScript under native Node 24 without `dist`; browser source SHALL run through Vite. Each application SHALL also build independently using local Vite+, producing self-contained output; emitted `.mjs` is permitted. Executable helper programs SHALL reside in readable source modules, not strings.

#### Scenario: Run source and isolated output

- **WHEN** source commands run with generated output absent and each application builds with sibling outputs absent
- **THEN** workspace imports resolve, source runs, and isolated outputs preserve existing commands, revision identity, process isolation, deadlines and cleanup

### Requirement: Checked behavioral regression coverage

Adjacent TS(X) behavior tests SHALL run through `vite-plus/test` under `pnpm test`. Module tests SHALL exercise public behavior rather than matching source text. UI tests follow `technical/administrative-access`.

#### Scenario: Verify preserved contracts

- **WHEN** local or isolated pre-merge acceptance runs
- **THEN** source, copied-bundle and actual accepted-package suites retain their distinct inputs and exercise the applicable probe, diagnostic, access, cancellation, storage fault/crash and role-isolation contracts
