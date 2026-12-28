# Design

## Context

See `proposal.md` for motivation. Source fixtures currently copy packages into `node_modules`, substitute a revision in JavaScript and import UI strings. The delivery suite extracts workflow blocks. Neither fixture model proves that the new modules work as shipped. The three technical deltas specify the enduring contracts.

## Goals / Non-Goals

Keep the command, HTTP, storage and distribution interfaces stable. Make dependencies visible in source, not implicit in generated programs. Do not introduce a new application, service, public command, storage schema, publication target or access policy. Changing the packaging command path does require updating contributor instructions.

## Decisions

### Type-check the code that runs

For `technical/application-boundaries`, use a strict shared baseline with separate Node and browser environments and explicit inclusion of TS, TSX, configs and colocated tests. Preserve Vite+ formatting, lint, import restrictions and type checking; include a local no-emit TypeScript check in `pnpm check` if Vite+ misses a project. Transpilation alone cannot prove coverage. Reject suppressed diagnostics, ambient escape hatches, implicit or explicit `any`, unchecked coercions and ignored files. Use named contracts at exports and nontrivial boundaries, discriminated results for expected failures and runtime guards for JSON, configuration, child messages, network and SQLite values. Keep small local inference.

Use native Node 24 erasable TS ESM, explicit relative `.ts` extensions, type-only imports and source package exports through real workspace links. Do not place TS under copied `node_modules` (Node skips stripping there), depend on TS path aliases or ask Node to load TSX. Exercise actual source entries in disposable processes. Pass validated revision and resource values at composition time: source fixtures use a source launcher and synthetic revision; production pack binds the full validated Git revision, never an environment override. Keep fixture controls out of production.

Use typed child modules for killable DNS and bounded inspection copying, not `-e`, eval, or a switch on a public CLI argument. In source launch the module; for single-file builds use a private child dispatch in the same ESM entry, with a constrained inherited channel and validated data, not caller-selected code or paths bypassing storage checks. Keep process isolation, descriptor ownership, hard deadlines, cancellation and reaping. Resolve SQLite lazily through one typed Node boundary rather than three source-text rewrites. Preserve synchronous transaction capability types, runtime thenable rejection, rollback, retirement and role-specific stores per `technical/durable-process-storage`.

### Compose two browser entries, embed one

For `technical/administrative-access`, separate shared page chrome, introductory content, illustration, local disclosure, live region, status fields and Refresh. Keep semantic HTML, typography, palette, spacing, responsive layout and keyboard order. Standalone `apps/gateway-admin` mounts shared local TSX via a real Vite HTML entry. It imports no protected entry, even behind a flag. Keep the existing loopback hosts and strict ports. Distinguish the absence of a status script from the absence of all scripts.

Use a typed client for response validation and bounded reads; a separate controller or hook owns visibility, generation, aborts, reader cleanup and subscriptions. Mount and unmount must tolerate repeated setup, hide and history events without duplicate loads. Never wait indefinitely for cancellation. Components receive typed state and actions, not fetch or timer handles.

`packages/admin-ui` owns real CSS, SVG and TSX plus a build-only adapter. Render initial protected markup from TSX at build time with empty values, reload guidance and hidden Refresh. Hydrate matching content and expose Refresh only when ready. Build one browser JS resource, stylesheet and icon, with fixed URLs. Reject missing or additional output. Return a typed immutable map of four exact paths to media types and bytes; the gateway owns authorization and the separate status resource. No server runtime rendering, compiler or asset directory. Use the same Vite+ pipeline in memory for source fixtures without writing `dist`. Only the pack step embeds finished results. Keep React dependencies with UI owners, test tools at root and required license text in distributed output, not extra archive members. Preserve the three workspace rewrites and exact jose 6.3.1.

### Trust publisher code separately from the checked image

`technical/gateway-image-delivery` previously prohibited all project execution in the publisher. Keep no checkout and make the sole project-code exception the independently verified publisher subset of `devops/`. A producer artifact containing scripts or even a producer-supplied digest would let the build choose code that receives registry authority. Sparse checkout still grants a broader source path than needed.

Use GitHub.com's [self-repository actions](https://github.blog/changelog/2026-07-30-reference-same-repository-actions-with-self-repository-syntax/) on a hosted runner supporting version 2.336.0 or later. `$/devops/prepare` and `$/devops/publish` resolve at the exact workflow commit without checkout, additional permissions or custom code downloads. Review those actions and their explicitly named regular helpers as part of the workflow trust boundary. Do not rely on isolation between steps of one job. There is no branch or artifact fallback.

Invoke scripts through quoted `GITHUB_ACTION_PATH` paths with explicit interpreters, isolated Python, verified tool paths and a clean working directory. Check both action manifests and workflow wiring in local tests. Keep only `actions: read`. No package install, application or image execution, or rebuild.

Keep producer binding, regctl bootstrap and archive verification separate from the final registry operation. Download by exact ID into a distinct data directory, reject unexpected entries and treat the original OCI layout only as data. Neither paths nor environment from artifact contents may influence command selection. Only the final publish step receives the environment credentials. Preserve authenticated grant and repository checks, serialized full-SHA targeting, conflict rejection, anonymous tag and digest verification, redaction and cleanup. External publication conditions are unchanged, not acceptance steps here.

## Risks / Trade-offs

- Source and bundle drift: exercise both and run the actual accepted tarball entry outside the workspace. Do not replace it with a copied build.
- DOM tests cannot prove layout or network isolation: retain sandboxed, externally loopback-isolated Chromium across source, package, dev and preview.
- Self-repository actions require a compatible runner. Fail closed if unavailable. Exercise trusted commands with isolated fixtures before merge, not live publishing.

## Migration Plan

Run DevOps, Node/TypeScript and React ownership tracks concurrently on disjoint files. Agree on `devops/package.sh <new-context>`, the admin resource-map type and the source launcher interface first. The TypeScript owner manages root dependencies, discovery and the lockfile. Each track supplies its acceptance helpers and documentation. One integration owner combines their outputs without competing edits. Run only targeted checks within tracks. Freeze one combined candidate and run the full sequence once alongside independent review of the same revision. Revert incompatible changes together; no data migration or release is needed.
