# Proposal

## Why

The workspace lacks strict TypeScript coverage, and executable strings obscure application, UI and delivery boundaries. This technical refactor makes those boundaries checkable while preserving existing behavior and package acceptance.

## What Changes

- Convert all four applications, shared packages and build/test configurations to strict TypeScript ESM with explicit boundary types and no type or lint escapes. Support Node 24 direct source execution without `dist` or parallel JavaScript sources, alongside independent Vite+ builds; emitted `.mjs` remains allowed. Demonstrate that `pnpm check` rejects real errors.
- Replace UI program strings with shared React TSX components, real markup, CSS and SVG. Separate protected and standalone entries, typed status transport and lifecycle ownership. Preserve presentation, exact protected routes, standalone isolation, a usable fallback when JavaScript fails, bounded cancellation and cleanup and required notices; gateway packing occurs only at build time, without eval.
- Colocate TS(X) behavior tests using `vite-plus/test`, Testing Library, user-event and a DOM environment. Replace fake-DOM and regex behavior assertions while retaining real Chromium, accepted-package integration, signatures, transport, storage and role invariants.
- Move delivery logic from `scripts/` and workflow inline code, including nested Python, bootstrap, checks, Buildx, smoke and publishing, into readable `devops/` modules with adjacent tests under `pnpm test`. Keep workflows declarative with one-line calls.
- Bootstrap the fresh publisher using a minimal set of independently verified, allowlisted `devops/` files retrieved strictly from `github.sha`, independently of producer outputs. Fail closed without checkout, artifact/application execution, installation, rebuild or additional permissions; publishing credentials belong exclusively to the final operation.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `technical/application-boundaries`: Add strict typed source, test coverage and independent build requirements.
- `technical/administrative-access`: Add React structure and UI tests; modify **Self-contained exact package acceptance** only for `devops/package.sh` and required notices, retaining every existing condition.
- `technical/gateway-image-delivery`: Add modular DevOps requirements; narrowly modify **Fresh main-only publisher** for trusted module retrieval, retaining external restrictions.

## Impact

Preserve exactly three gateway workspace devDependencies, `jose` 6.3.1, frozen installation with strict 1440-minute release age, artifact bindings and behavioral validation. Record development rules in `AGENTS.md` and developer documentation; use `write-public-docs` for `public-docs/local-development.md`, including the packaging path change.

Verify the refactor locally or in isolated pre-merge CI. Publication completion, business and storage contracts, and user behavior remain unchanged.
