# Tasks

## 1. Establish the private component package

- [ ] 1.1 Create `packages/ui-kit` with source exports, React peer dependencies, TypeScript settings and a `vp pack` build. Add the gateway workspace dependency, update the lockfile and verify `pnpm install --frozen-lockfile` with the existing release age policy.
- [ ] 1.2 Move Button, Input, Select, Dialog, Sheet, Separator and Table with their compound parts. Export components and types through the package root. Verify an import test runs before any build and the kit has no dependency on application code.
- [ ] 1.3 Add colocated tests for Select inside Dialog, covering pointer and keyboard selection, duplicate labels, focus return, Escape, disabled states and unintended form submission. Run `pnpm test packages/ui-kit`.
- [ ] 1.4 Extract the public theme stylesheet and configure Tailwind to scan kit sources. Verify the built dashboard contains kit-only state styles and uses the existing theme, and that chat highlighting stays application-owned.
- [ ] 1.5 Update gateway imports and shadcn configuration, remove the old UI directory and point the native select diagnostic from PR #25 at the kit. Verify no consumer or generator still targets the old directory and run the gateway component tests.
- [ ] 1.6 Document the package, its public imports and theme setup in `docs/architecture.md`. Check the documented entry points against the package exports and the gateway imports.

## 2. Consolidate reusable controls and patterns

- [ ] 2.1 Add SegmentedControl and SearchInput. Migrate the Agents and Daemons filters, runtime source switcher and shared search fields. Test pressed state, filtering, accessible names and switching sources without unintended resets.
- [ ] 2.2 Add Checkbox, Radio and Textarea. Migrate onboarding, runtime selection and Telegram settings. Test labels, disabled fieldsets, checked values, read-only command selection and forwarded refs.
- [ ] 2.3 Extract DropdownMenu from chat actions and remove the gateway's direct Radix dependency. Test keyboard dismissal, rename and archive actions, including opening the rename dialog from the menu.
- [ ] 2.4 Move Skeleton and FieldSkeleton and consolidate reusable Badge, Alert and EmptyState presentation. Verify loading announcements, status text, errors and empty-state actions through component and view tests.
- [ ] 2.5 Exercise application adapters with the shared controls. Run the agent, chat and Telegram suites and verify identically named agents retain distinct IDs, stale selections block submission, unavailable bindings remain visible and resetting an override follows the parent.
- [ ] 2.6 Add usage examples for the new controls to the kit's developer documentation. Verify each example uses the public entry point and explains which state the caller owns.

## 3. Enforce the application boundary

- [ ] 3.1 Expand `react/forbid-elements` in the root Vite+ config for the covered controls and table elements. Test that application JSX fails with a replacement hint while kit internals and structural markup pass.
- [ ] 3.2 Configure restricted imports for Radix, the retired directory and private kit paths. Verify failing TS and TSX fixtures for direct, relative, aliased and re-exported paths alongside passing public root and theme imports.
- [ ] 3.3 Add the TypeScript Oxlint plugin under `scripts/lint` with root dependencies, type checking and test discovery. Verify the plugin loads from a clean install before building and add a test comparing reserved names to the kit's public runtime exports.
- [ ] 3.4 Implement scope-aware component origin checks. Test valid kit aliases and namespaces, mismatched aliases, foreign components, local declarations, shadowing, application re-exports, feature wrappers and unrelated types and properties.
- [ ] 3.5 Limit the specialized message input exception to the actual composer integration. Verify a lookalike namespace and use outside the composer fail, and run chat tests for Enter, Shift+Enter and queue handling.
- [ ] 3.6 Exercise the configured lint rules on isolated positive and negative fixtures with the local Vite+ CLI. Check file locations, actionable errors and exit codes. Verify a prohibited dropdown fails the same `pnpm check` command used by CI.
- [ ] 3.7 Update `AGENTS.md` with the reuse and extension policy. Verify that it names the public package, explains when a feature wrapper is appropriate and directs new shared controls to the kit.

## 4. Verify the integrated dashboard

- [ ] 4.1 Run `pnpm check`, `pnpm test` and `pnpm build` in CI order from a clean install. Confirm all checks pass without prebuilt kit files.
- [ ] 4.2 Run the existing release packaging verification in a temporary output directory. Confirm only gateway and daemon are published targets and the installed gateway serves its dashboard and theme outside the workspace.
- [ ] 4.3 Compare development and packaged views at desktop and mobile widths. Verify long menus in dialogs, scrolling, focus rings, chat actions, responsive tables and Telegram inheritance controls with test data. Record the observed results.
