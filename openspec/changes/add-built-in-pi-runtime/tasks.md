# Tasks

Sections 1–7 record the original implementation. Sections 8–10 revise the provider and key copy and replace the Pi-specific workspace handling from tasks 3.3, 4.3, 5.2 and 6.2.

## 1. Negotiate the extended protocol

- [x] 1.1 Add TypeScript schemas in `packages/protocol` for the assistants variant, built-in runtime identity, instruction modes and Pi-only provider settings. Test unknown fields, external launches with Pi settings, credential-free instructions, limits and unchanged legacy frames.
- [x] 1.2 Update Gateway endpoint selection and daemon registration, dispatch and steering checks. Exercise both upgrade directions, a proxy filtering the new offer, base enrollment and the original steering, sessions and runtime variants in the connection tests.
- [x] 1.3 Document the peer matrix in `docs/architecture.md` and use the public-docs skill to update `public-docs/daemon-setup.md` with proxy offers and upgrade order. Check the examples against both legacy and upgraded registrations.

## 2. Build Pi inside the daemon package

- [x] 2.1 Add `apps/daemon/src/runtimes/pi/index.ts` as the private Pi entry point. Add the Pi SDK to `apps/daemon/package.json` and reuse the daemon's ACP SDK. Adapt only the required upstream sources with attribution, marked modifications, Apache license and notices. Verify a frozen install under the current release-age policy.
- [x] 2.2 Implement ACP initialization, isolated session creation, persistence, resume, load and replay. Run a stdio fixture through two simultaneous conversations and fresh processes. Verify distinct contexts, correct replay and an identified missing-session error.
- [x] 2.3 Implement the provider adapter and in-memory bootstrap. Capture streaming requests at a local OpenAI-compatible test endpoint. Assert the exact URL, model, all four auth modes, proxy headers, no unintended Bearer value, literal expressions, cancellation and safe handling of redirects and provider errors.
- [x] 2.4 Disable host resource discovery, native tools, title calls and slash handlers. Assert captured system text for Append, Replace and absence on new, resume, load and after compaction. Test hostile workspace defaults, shell requests and literal `/status` with no extra model call.
- [x] 2.5 Configure `vp pack` in `apps/daemon` to build `dist/index.mjs` and `dist/runtimes/pi/index.mjs` with the required assets, licenses and notices. Verify a root `pnpm build` retains only two public packages. Test the Pi entry from an extracted daemon archive without a checkout or global Pi and run the development launcher before a build. Verify daemon help and version work without credentials or loading the Pi SDK.

## 3. Expose and install Pi on the host

- [x] 3.1 Separate built-in lookup from editable definitions across list, check, launch, CLI wizard and the private socket. Test a clean account, a custom `pi`, prohibited mutations, invalid files, legacy clients and independent worktree identities.
- [x] 3.2 Extend explicit checks and saved results with prompt support. Cover missing, null, empty, Append and override advertisements, failed and stale checks, replacement, legacy results and a one-request handshake without provider access.
- [x] 3.3 Extend the runtime management API, OpenAPI and binding reconciliation. Test editable revisions, concurrent lists, returned workspace roots and a downgrade that preserves Pi chats while still reconciling missing external IDs.
- [x] 3.4 Stage a complete versioned service distribution and validate the online fast path. Exercise launchd and systemd installation, failed staging, same-version no-op, upgrade and restart with the original package and npx cache unavailable. Verify private data and identity survive.
- [x] 3.5 Handle runtime IDs in the management client and HTTP routes. Test the client's encoded Pi check and direct requests with `builtin:pi` and `builtin%3Api`. Expect 200 with a literal ID for successful checks, 409 `runtime_read_only` for Pi mutations and 400 for malformed escapes, encoded separators, double encoding and invalid IDs. Verify rejected requests never reach the daemon and editable `pi` still works.
- [x] 3.6 Use the public-docs skill for `public-docs/runtimes.md`, `public-docs/daemon-setup.md` and `public-docs/management-api.md`. Verify clean-host lists, checks, external-only editing, supported modes, service upgrades and volume instructions against the packaged CLI and API. Check the encoded Pi path, literal JSON ID and read-only conflict against OpenAPI and actual responses.

## 4. Store provider and agent settings

- [x] 4.1 Add the provider and named-key store with separately encrypted secrets and protected key material. Test database reopen, rotation, unavailable keys, ciphertext isolation, redaction and compatibility with existing Telegram tokens.
- [x] 4.2 Implement provider and key management routes, client methods and OpenAPI. Test CRUD, header preservation and replacement, casing conflicts, unsafe input, base URL changes, referenced-resource conflicts, origin checks, no-store responses and safe readback.
- [x] 4.3 Migrate agents to optional instructions and explicit Pi selections. Extend agent API schemas and transactions. Test two distinct keys, shared keys, no-key providers, missing or foreign IDs, external rebinding, managed paths, edits without an environment change and rollback on invalid input.
- [x] 4.4 Copy instruction settings atomically at Web and Telegram conversation creation. Reopen an upgraded database twice and verify older chats remain unchanged. Test edits before first send, clears, active and queued work, archived chats and Telegram `/new`.
- [x] 4.5 Use the public-docs skill to add `public-docs/providers.md` and update `public-docs/management-api.md`. Exercise sanitized API examples for proxy headers, auth modes, key selection, rotation, deletion conflicts and restoring a database with its matching key.

## 5. Deliver agent settings on real turns

- [x] 5.1 Extend admission and dispatch with the private conversation snapshot and current Pi settings. Test Web and Telegram rejection on unsupported peers, bounded UTF-8 payloads, obsolete owners, duplicate starts, missing secrets and reconnects without replay or disclosure.
- [x] 5.2 For `builtin:pi`, launch the bundled Pi entry as a daemon child process with ACP over stdio, a private bootstrap pipe and a validated private workspace. Verify the child's entry path and process ID. Test path substitution, a spoofed ACP identity, incompatible session storage, equivalent upgrades and isolation from external children. Inspect arguments, environment, state files, check records and logs for sentinel secrets.
- [x] 5.3 Refresh Pi settings before warm reuse and confirmed fresh starts. Rotate a key, change a header and reassign a model between turns. Verify the next request uses current values with preserved context, and failed refresh cannot use a cached key.
- [x] 5.4 Apply live system prompt capabilities in the pool and prompt handler. Verify native new, resume and load requests, unsupported Replace, changed capabilities, rejected setup and blank settings with scripted external ACP programs.
- [x] 5.5 For context delivery, assert one instruction block followed by the original input on the first prompt of each new session only. Cover warm reuse, resume, load, steering, attributed Telegram input, cancellation, reconciliation and confirmed fresh context. Check transcript, title and preview for duplicate or synthetic messages.
- [x] 5.6 Update Chats, Telegram reviews and the management API summary for fresh context. Test the same explanation with instructions present, absent or later edited. Verify the pending message is identifiable, the review discloses no instruction state, one confirmation sends it once without earlier history, and decline or expiry starts nothing.
- [x] 5.7 Update `docs/architecture.md` for direct inference and the session lifecycle. Use the public-docs skill for `public-docs/chats.md`, `public-docs/telegram.md` and `public-docs/management-api.md`. Check the examples against both review surfaces. Distinguish session recovery, a fresh session with the original chat instructions and no earlier history, and a new conversation using current instructions.

## 6. Expose the settings in the dashboard

- [x] 6.1 Add Providers navigation, management forms and named-key actions with shared UI Kit controls. Verify masked edits, independent proxy headers, auth modes, conflicts, keyboard focus and mobile navigation using synthetic data.
- [x] 6.2 Update Runtimes, Add agent, Edit agent and Configuration. Test built-in restrictions, external workspaces, model and key visibility, stale responses, cleared dependent selections and a manual model ID when Gateway cannot reach the provider.
- [x] 6.3 Add the multiline Instructions editor for every runtime. Verify Append and Replace, disabled Replace, unknown support with explicit Check, context delivery without a mode selector, and clearing without a chat warning. Preserve the existing environment change confirmation.
- [x] 6.4 Adapt Chats warnings, details and `auth_required` guidance to the conversation's runtime. Test Pi and an external `pi` before and after the agent moves. Verify the provider charge warning for both, accurate file access wording and the respective Providers or daemon account instructions.
- [x] 6.5 Update Storybook navigation and Providers stories for empty, populated, key rotation, masked headers and conflict states. Inspect keyboard navigation, mobile width and reconnects in `pnpm storybook`.
- [x] 6.6 Add Storybook Runtimes stories for Pi alone and alongside an editable `pi`. Retain the legacy empty state. Verify status buttons, tooltips, Check all and Refresh with keyboard and touch at mobile width and after reconnecting. Only the editable row should offer Edit and Remove.
- [x] 6.7 Update Storybook Agents create, edit and Configuration stories for Pi, external, no-key, missing provider, unknown support, both modes, disabled Replace and context delivery. Verify selector resets and no instruction-change notice on desktop and mobile after reconnecting.
- [x] 6.8 Update Storybook Chats failure and recovery stories. Compare Pi and external file warnings and authentication guidance, then inspect Web and Telegram fresh-context choices. Verify safe wording, no private instructions and working confirm and cancel actions on desktop and mobile after reconnecting.
- [x] 6.9 Use the public-docs skill to update `public-docs/overview.md`, `public-docs/agents.md`, `public-docs/providers.md` and `public-docs/chats.md`. Follow the first-chat and two-key examples from a clean daemon. Check the supported modes, file access warnings and recovery steps for Pi and external authentication errors against the dashboard.

## 7. Verify distribution and end-to-end behavior

- [x] 7.1 Extend `scripts/release/pack.ts` and release fixtures to exercise Pi from the installed offline npm archive. Assert the two public package identities, license files, startup cost, installed size and a streamed reply with no downloads.
- [x] 7.2 Extend `scripts/release/smoke.ts` for Linux amd64 and arm64. Verify the non-root packaged pair against a local model endpoint, replacement with the same volume, resumed context, absent local secrets and previous-stable registration. Keep release helpers in TypeScript under `scripts/`.
- [x] 7.3 Use the public-docs skill to update `public-docs/releases.md` and align `docs/releasing.md` with packaged checks and rollback. Verify documented release commands against the CI workflow without publishing.
- [x] 7.4 Run an end-to-end matrix with two Pi agents on different keys and an external ACP agent on the same host. Verify direct requests, instruction isolation, mid-chat rotation, eviction, cancellation, mixed peers and no credential crossover. Run `pnpm check`, `pnpm test` and `pnpm build` from the root.

## 8. Revise provider and key wording

- [x] 8.1 Remove Pi and daemon references from Providers and named key interface text, including the page description, empty state and endpoint hint. Test visible and accessible text, preserved operator names, secret masking, rotation and assignment conflicts.
- [x] 8.2 Update the Providers stories in Storybook for empty and populated lists, add and edit dialogs, key rotation and removal conflicts. In `pnpm storybook`, check the revised wording and keyboard navigation on desktop and mobile after reconnecting.
- [x] 8.3 Use the public-docs skill to align `public-docs/providers.md` with the revised provider and key controls. Follow the add and rotate steps and verify that the guide still explains endpoint reachability and credential trust.

## 9. Resolve workspaces for every runtime

- [x] 9.1 Remove `workspaceRoot` from runtime schemas, daemon lists, CLI, local socket and Gateway responses. Accept `scratch` or an absolute path in `sessions.start` on the assistants protocol. Test Pi and external frames, legacy Host path turns and rejection of unsupported Scratch turns before Web or Telegram admission.
- [x] 9.2 Update agent validation, storage, OpenAPI and conversation snapshots. Test both choices for both runtime kinds, omitted workspace on creation, invalid paths, model selection, atomic environment changes and existing absolute paths after a database upgrade. Verify that saving a binding touches no workspace.
- [x] 9.3 Resolve one working directory for child launch and ACP setup on the daemon. Test distinct private Scratch directories under the OS temporary directory, shared Host paths, unavailable paths and Pi session storage independent of either workspace. Verify neither mode changes Pi tools or exposes credentials to external programs.
- [x] 9.4 Save the Scratch path with the session binding in private daemon state. Test warm reuse, eviction, credential refresh, restart, resume, load, confirmed fresh context, temporary file loss and unsafe paths. Verify cleanup never touches Host paths or recoverable sessions.
- [x] 9.5 Update `docs/architecture.md` and use the public-docs skill for `public-docs/management-api.md`, `public-docs/runtimes.md` and `public-docs/daemon-setup.md`. Check API examples for both choices, mixed versions, host permissions and the distinction between temporary files and persistent session records against a running pair.

## 10. Show workspace choices in Agents and Chats

- [x] 10.1 Use UI Kit Select and Input in Add agent and Edit agent for every daemon and runtime. Map **None** to `scratch` on save and back on read. Test the **None** default, conditional **Host path** input, validation, clearing stale paths, switching runtimes and environment warnings.
- [x] 10.2 Show the choice in Configuration, New chat, the thread and chat details. Verify **None** appears alone without a path or explanation. Test Host path search, long paths and unchanged Web and Telegram snapshots after an agent moves.
- [x] 10.3 Update Storybook Agents and Chats stories for **None** and **Host path** on Pi and external runtimes. Retire the Pi form without a workspace selector and the external path-only form. In `pnpm storybook`, check Add, Edit, Configuration, New chat and chat details on desktop and mobile after reconnecting. Verify **None** has no path, hint or tooltip. Check path validation, mode changes, environment warnings and restored selections.
- [x] 10.4 Use the public-docs skill to update `public-docs/overview.md`, `public-docs/agents.md`, `public-docs/chats.md` and `public-docs/telegram.md`. Follow both setup paths and verify the examples use the dashboard labels **None** and **Host path**, show a path only for **Host path** and explain the effect of changing the saved workspace.
- [x] 10.5 Exercise both workspace modes with Pi and an external runtime on different daemons through Web and Telegram. Verify independent sessions, a confirmed fresh start and packaged Pi recovery after container replacement with the same state volume and an empty temporary directory. Run `pnpm check`, `pnpm test` and `pnpm build` from the root.
