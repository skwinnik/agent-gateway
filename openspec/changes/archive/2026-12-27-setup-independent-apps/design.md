# Design

## Context

See [proposal.md](proposal.md) for motivation and [technical/application-boundaries](specs/technical/application-boundaries/spec.md) for lasting constraints. `technical/gateway-image-delivery` remains authoritative and unchanged.

Today only `apps/gateway` exists. Its `vp pack` build bakes the Git revision into one ESM file. Root scripts use Vite+; workspace globs already include `packages/*`. Gateway tests copy source into a temporary directory before substituting a synthetic revision, so adding a bare workspace import would break resolution there. Delivery tests use synthetic tarballs; `scripts/package.sh` separately packs the real gateway and compares its manifest directly with the source manifest. That comparison must account for pnpm rewriting workspace development dependencies.

## Goals / Non-Goals

**Goals:** Demonstrate executable boundaries with minimal production code, repeatable isolated checks and a self-contained gateway artifact. Keep all acceptance evidence obtainable before merge.

**Non-Goals:** Implementing the planned agent, bot or administration services. No storage, authentication, runtime drivers, polling, dashboard, CI changes or publication work. Public documentation must distinguish these entry points from future integrations.

## Decisions

### Workspace and commands

Use `@agent-gateway/gateway`, `@agent-gateway/agent-host`, `@agent-gateway/telegram` and `@agent-gateway/gateway-admin`. Node applications and the shared library use `vp pack`; the UI uses `vp build`, `vp dev` and `vp preview`. Node application `start` scripts execute `node dist/index.mjs`. Retain root dependency-ordered build and the strict 1440-minute release age without exclusions.

Document these commands from the repository root, replacing `<app>` with each of the four names above without the scope:

```sh
pnpm --filter '@agent-gateway/<app>...' run build
pnpm --filter '@agent-gateway/<app>' run start
```

For gateway-admin, `start` runs `vp preview --host 127.0.0.1`; its separate `dev` script runs `vp dev --host 127.0.0.1`. Set both server hosts in configuration too. The dependency-inclusive build selector includes workspace development dependencies; verify its actual selected projects for every app. Unfiltered recursive startup is not an independence check. Plain package-only build commands do not promise to prepare dependencies.

### Small shared probe contract

Create `packages/gateway-probes` as `@agent-gateway/gateway-probes`, containing pure probe paths, exact health content and revision validation. Gateway and both diagnostics consume it. A separate export may hold the shared read-only checker used only by diagnostics; keep the gateway import limited to pure definitions. No shared module imports an app or integration SDK. Avoid speculative protocol packages and CLI frameworks.

Declare the bundled workspace package as `workspace:*` in consumer development dependencies. Expose its ESM source for clean-checkout test resolution and explicitly bundle it into each Node app using the installed Vite+ pack facilities. Its own `build` remains `vp pack`. No runtime package installation is required for accepted application bundles. Production external dependencies were considered, but would violate the existing single-file scratch runtime. Inspect installed build options and prove the emitted artifact rather than assuming bundling from dependency placement.

Configure a standard lint import restriction rule for app boundaries in root `vite.config.ts`; no such restrictions exist there today. Review source imports, manifests, the lockfile and `pnpm --filter '@agent-gateway/<app>' list --depth Infinity --json` for each app's full dependency closure, including development dependencies. Repeat this review after all four apps exist to verify no direct or transitive sibling dependencies and no provider, bot or agent runtime SDKs in the gateway closure. The small shared package has no third-party dependencies. Do not introduce a custom dependency scanner.

### Diagnostic behavior

Each app owns its identity, argument entry point and process exit. Default and `--help` paths are offline. The explicit form is `check --gateway http://127.0.0.1:8080`, passed after the per-app `start` command. Reject duplicate, missing and unknown arguments before I/O. Use Node URL parsing and built-in HTTP facilities; accept only a bare HTTP(S) origin with optional trailing slash and reject credentials, path, query and fragment.

Run the two GET probes sequentially with one five-second deadline covering connection, headers and complete body reads. Abort/cancel on failure, reject redirects, cap each streamed body at 1 KiB and do not retry. Validate exact bodies without trimming. Print application identity and revision only after both probes succeed; errors exit nonzero. A one-shot diagnostic establishes boundaries without pretending to enroll an agent or operate a bot.

### Admin entry page

Use plain semantic HTML, CSS and minimal JavaScript with the existing Vite tooling. Show the application name and a clear statement that administration is not implemented. Provide no gateway requests, forms for configuration, simulated administration or credentials. A framework or dashboard component library offers no value for this page. Confirm standalone desktop/mobile rendering, keyboard behavior and network activity in a browser.

### Preserve real package checks

Keep the exact two-member tarball allowlist and regular-file checks in `scripts/package.sh`. Derive the entire expected packed manifest from the checked source manifest, explicitly rewriting only the known `@agent-gateway/gateway-probes` `workspace:*` development dependency to that local package's exact version, plus any other precisely verified pnpm transformation. Reject unknown workspace entries and compare every remaining field; never delete all development dependencies, accept arbitrary metadata or derive expectations from the tarball itself.

Use the actual pinned pnpm pack output to establish expected rewriting before finalizing fixtures. Preserve negative tests for extra, duplicate, linked and altered members; add missing-member and rewritten-metadata cases, including optimized Python execution. Execute the accepted `index.mjs` in a fresh directory without node_modules or checkout imports. Verify the generated context has only `index.mjs` and the revision-stamped Dockerfile. Existing PR CI covers the real image smoke separately; this change adds no Docker task or CI edit.

### Test-first and documentation

Start with failing synthetic tests imported from `vite-plus/test`. Adapt the existing source-copy harness to copy the minimal shared source package and its manifest into the isolated fixture's module-resolution tree, preserving real imports and revision substitution. Exercise both CLI entry points and all synthetic diagnostic cases from sources in this pre-build suite. Do not require `dist`, a prior build, or fallback to checkout modules for `pnpm test`. Built-process tests are a separate post-build verification phase and must not break the clean pre-build suite.

Use serialized gateway process tests because port 8080 is fixed; stop and reap each child with bounded waits. Test invalid baked revisions in isolated fixtures and test both signals, exact probes, 404 variants and ignored runtime overrides. Use local synthetic HTTP servers for diagnostic failures, including a stalled body after successful headers and a redirect target that must never receive a request. Retain the five-second diagnostic execution budget; measure it separately from a bounded subprocess startup allowance in the test harness and record both, without extending the check deadline.

Verify an offline independence matrix with a fresh generated-output-free start for each app and sibling processes stopped: build only that app and its required shared packages, then run gateway probes, CLI default/help or UI development/preview as appropriate. Follow with a separate explicit integration stage that builds gateway and both CLIs and checks each CLI against the running built gateway. Stop and reap all processes. Finally run the full root `pnpm build` before actual package/context validation, since isolation checks may remove earlier `dist` output.

Use `write-public-docs` during implementation to add a concise local-development page, link it from the public index and reference, and verify every stated command and expected result. Keep the existing planned Telegram experience labeled as planned. Only the second ledger checkbox can be completed after all local evidence passes.

## Risks / Trade-offs

- Workspace imports break copied-source tests → supply the real source package inside each fixture and run the complete suite before any dist exists.
- Pack externalization silently retains a runtime import → execute the actual packed bundle without workspace files or installed packages.
- pnpm metadata rewriting causes false failures → model only observed deterministic transformations and retain full equality and adversarial fixtures.
- A timeout covers headers but not body completion → keep one abort deadline active through bounded body reads and test stalled streams.
- Scaffolds imply working integrations → name their diagnostic/scaffold status explicitly in help, UI and verified public docs.

## Migration Plan

Implement and verify locally in task order; no data migration or deployment is needed. Retain the existing gateway entry point and delivery interface throughout. A rollback removes the new apps/package and restores the former imports, manifest checks and command documentation together. Completion depends on pre-merge evidence only, not publication or a main-only run.
