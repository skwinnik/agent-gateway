# Design

## Context

The daemon launches one ACP process per active conversation. Its pool checks the launch definition on every turn, reuses warm processes and prefers resume to load. Gateway stores a conversation's environment when Web or Telegram creates it. Today both agent inputs and the WSS session protocol are strict, the runtime list describes only editable entries, and a complete list can permanently invalidate a missing binding. See [the proposal](proposal.md) for user outcomes.

## Goals / Non-Goals

**Goals**

- Use one session lifecycle for bundled and external processes. Keep instruction delivery independent of provider credentials.
- Keep the npm archive self-contained for offline installation, both image architectures and services that outlive the npx cache.
- Keep the distinction between permanent binding loss, temporary configuration errors and an unavailable session.

**Non-Goals**

- No general-purpose secret delivery to external programs. No changes to host login, MCP grants, managed memory, skills or channel routing.
- No inference relay, host allowlist, automatic key selection, provider failover or new public runtime package.

## Decisions

### 1. Build two entry points in the daemon package

Keep the Pi SDK integration and ACP adapter in `apps/daemon/src/runtimes/pi/` and declare their dependencies in `apps/daemon/package.json`. Pi ships and upgrades with the daemon, so both entries share one workspace package. Use `vp pack` to build `src/index.ts` into `dist/index.mjs` and `src/runtimes/pi/index.ts` into `dist/runtimes/pi/index.mjs`. Only the daemon CLI is public. Keep Pi SDK imports confined to the Pi entry and its modules so ordinary CLI commands never load the SDK.

The daemon resolves the Pi entry relative to its own installed location and launches it as a child process with `process.execPath` and the absolute entry path. Use ACP over stdio so the existing session pool manages Pi and external runtimes alike. In development, launch the TypeScript entry as a child through the existing Vite+ loader without a prior build.

The root build must populate `dist/runtimes/pi/` with the self-contained runtime, assets, licenses and notices because release packing skips lifecycle scripts. The daemon npm archive includes both entries and Docker unpacks that same archive. Validate the built tree against an empty home and offline package cache, including dynamically loaded provider code and package metadata. Record size and cold start on both target architectures.

Stage a complete immutable installation under the account's private bin directory, check required files and switch the service to it only after staging succeeds. Keep the old tree until startup succeeds. Update `setup`'s existing online fast path to compare distribution identity and completeness. Test both launchd and systemd service paths after removing the original package.

### 2. Separate built-in identity from executable discovery

Reserve `builtin:pi` for reads, checks, bindings and execution. The colon is outside the current editable ID grammar. Keep the existing validator for custom IDs, discovery and `runtimes.json`. Resolve a discriminated built-in descriptor before command resolution and merge it into the effective list. Never synthesize a writable launch definition or infer identity from a name, command or ACP advertisement. Preserve external revision checks and the failure behavior of malformed files.

The dashboard client encodes the colon as `%3A`. Match the HTTP route first, decode just the captured runtime ID segment once, then validate the result against the editable ID grammar or the exact built-in ID. Return `400 invalid_request` for malformed escapes, embedded separators or invalid IDs. Keep JSON IDs literal. Recognize Pi at the management boundary so a valid attempt to add, replace or remove it returns `409 runtime_read_only` before any daemon call. Keep editable launch schemas narrow.

Use a stable logical Pi identity and session format generation for binding evidence. Keep installation paths, provider settings, secrets and build versions out of this evidence. Cache built-in check results by build identity separately. This permits compatible upgrades and key rotation without invalidating chats.

### 3. Manage providers and bind named keys in Gateway

Use management resources under `/api/v1/providers` and nested `/{providerId}/keys`, with public schemas and the existing access checks. Store provider metadata, encrypted header values and named key rows with stable IDs. Factor the owner-only vault used by Telegram into a reusable helper with a separate `providers.key`, binding ciphertext to its purpose, record and generation. Keep existing Telegram ciphertext readable. Only explicit writes supply secrets. Reads expose IDs, names, header names and presence. Editing preserves unchanged values by reference, and replacing a value never requires revealing it.

Use one OpenAI-compatible base URL per provider for Chat Completions and model listing. Support Bearer, X-API-Key, a custom key header with optional literal prefix and no key. Additional headers are independent and may carry reverse proxy credentials. Reject duplicate names including generated auth, routing or framing overrides, control characters and invalid URLs. Prevent redirect forwarding and require fresh secret entry when retargeting the base URL. A simple URL edit must never redirect stored keys to another endpoint.

A Pi binding selects `{providerId, keyId, model}`, with a null key only for no-key auth. Validate the provider, key ownership and model ID syntax transactionally. Saving never queries the endpoint or depends on list membership. Referenced providers and keys cannot be removed. Validate dependent agents before changing authentication. External agents have no such selection. Resolve the active selection for each turn. In-flight requests finish with their original settings. Model or key edits take effect on the next turn without changing the environment revision. Secret versions remain independent of agent and instruction revisions.

### 4. Negotiate extensions and isolate Pi turn credentials

Add `agent-gateway.v1.sessions.assistants` ahead of the existing steering variant on registration. Include steering, runtime management and sessions. Retain the prior offers and base enrollment. Gate new runtime summaries and strict session frames on negotiation. Keep legacy remote lists in the old shape and use an explicit version for the local runtime socket so old clients cannot misparse new replies. A legacy listing is authoritative only for external definitions. Scope reconciliation in `Bindings.list` accordingly. Reject admission for an unsupported turn before saving a user message or dispatching secrets. Never omit required instructions to make a turn fit an old peer.

For upgraded peers, extend `sessions.start` with the chat's workspace choice, instruction snapshot and a Pi-only launch payload. Both assistants variants accept `scratch` or an absolute path for both runtime kinds. Earlier variants keep their absolute path contract for external programs. Reject unsupported Scratch turns with `unsupported_daemon` before admission. Never substitute a path on Gateway.

Build the Pi payload just before dispatch in the coordinator, outside the generic turn projection also used by steering and reconciliation. Use the existing owner, generation, instance, conversation, environment and turn checks. Validate encoded sizes against the 256 KiB frame before sending. Bound provider settings and instruction text explicitly and allow larger agent/provider management bodies than the current 4 KiB default only on those routes.

```text
Gateway -- authenticated WSS --> daemon -- private child pipe --> Pi
                                  daemon <-- ACP stdio --------> Pi
                                                                 |
                                                                 +--> provider
```

Resolve only the chosen credential and provider headers. Separate secrets from retained start data, progress buffers, deduplication records, checks and binding fingerprints. Pass them to the verified bundled entry over an inherited one-way pipe, never via ACP prompt data, command arguments, process-wide environment or files. Discard setup material after handoff or a failed attempt. If context is lost, resolve it again for the authorized Pi-only `sessions.continue` payload. The child uses in-memory auth. No new network listener is required.

Compare a non-secret version of the resolved selection, endpoint, headers and key before warm reuse. On change, retire the idle process and recover the same session with the new configuration. Never reuse stale credentials after a failed refresh. Pi sends inference requests directly to the provider. An external program claiming the same ACP name receives no bootstrap channel.

### 5. Constrain the Pi process

Use the unmodified [Pi SDK](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/sdk.md) with an explicit model, isolated settings, session manager and empty resource loader. Adapt only session, stream, cancellation and replay code from [pi-acp 0.3.6](https://github.com/wenzewoo/pi-acp/tree/v0.3.6). Port it to the workspace ACP SDK and retain Apache-2.0, upstream NOTICE including OpenMA, attribution and change markers. The upstream CLI resolves an existing installation and registers extra tools.

Disable local and discovered tools, extensions, templates, project instructions, slash handlers and automatic title calls. Use a minimal assistant default for Append and no-instruction sessions. For Replace enforce the exact system text at the final model context transformation, including after compaction. Test captured requests rather than relying on a prompt prefix. Keep ACP stdout protocol-only. Use an explicit request adapter to set the final literal headers and suppress SDK default authorization in non-Bearer modes. Never interpret Pi configuration expressions such as `!command` or `$NAME` in Gateway values. Disable ambient credential lookup and redirects. Keep credentials and provider headers out of Pi's serialized model and session records.

### 6. Freeze instructions at conversation creation

Add optional `instructions: {text, mode}` to agents and a private copy to conversations. Store the copy, including absence, in the same transaction as `History.createConversation`. Both Web and Telegram reach this path. Never join to current instructions when starting or restoring a turn. Existing conversations start with no instructions. A fresh context in the same conversation keeps the copy. Telegram `/new` causes the next admitted message to create a different conversation.

Use the same explanation in Chats and Telegram for every fresh-context decision. “Start a fresh session with the pending message? The chat’s original instructions still apply if set. Earlier messages won’t be sent.” This keeps the private snapshot out of both reviews, including whether instructions exist. Keep the pending message identifiable and preserve the existing decision controls.

Use a shared negotiation function for runtime checks and live initialization. Preserve verified support in the last successful check for the matching definition. Show unknown for missing, failed or stale checks and offer an explicit Check. Opening a form never launches a program. Default to Append. Map the UI label Replace to ACP `override`. Treat context delivery as a derived behavior, with no third selectable mode. Store the default Append preference when the selector is hidden. Recover a context-only session without adding either a new prefix or a native system prompt even if the program later gains capabilities.

| Live ACP advertisement                                                | Delivery for nonempty instructions                                                         |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `sessionCapabilities.systemPrompt.mode.override` present and non-null | Send the selected mode on new, resume and load.                                            |
| `systemPrompt` present without override                               | Allow Append. Disable Replace and fail before prompting if a saved Replace is unsupported. |
| Missing or null `systemPrompt`                                        | Omit that field. Prepend a separate text block once to the first prompt after new.         |

Track whether setup actually created a new session. Prefix only the first dispatched `session/prompt` of that session, including a confirmed replacement. Keep the original text or attributed Telegram input as the second block. Never prefix warm prompts, steering, resume or load. Preserve delivery metadata with the session binding so recovery cannot silently switch a previously native prompt to an unsupported mode or duplicate a context prefix. Fail safely on incompatible recovery without automatic replacement or retry. A failed initialization is distinct from a successful handshake advertising no prompt support. See [ACP session setup](https://agentclientprotocol.com/protocol/v1/session-setup#system-prompt).

### 7. Fit the existing dashboard

Expose Providers as a management destination. Let the field labels and actions identify endpoints, authentication, headers and keys. Omit the page introduction and redundant form descriptions. Keep Pi and daemon references out of provider and key controls, including empty states and errors. Keep runtime-specific credential selection in the agent form.

Use the existing agent dialogs and Configuration tab for Pi settings and optional instructions. Use UI Kit Select, Textarea, Input and action menus with the existing responsive navigation. Clear stale selections when the daemon, runtime or provider changes. Show a short explanation of context delivery only where applicable. Keep the current environment warning exclusively for real binding moves. Exclude instructions from transcript, chat details and change notices.

Use one **Workspace** Select for every daemon and runtime in Add agent and Edit agent. Offer **None** (the default for new agents) and **Host path**. Map the API value `scratch` to **None** everywhere in the dashboard. Display that label alone, without a path, tooltip or explanation. Show a required absolute path Input only for **Host path** and discard the path when switching to **None**.

Show the saved choice in Configuration and New chat, and the original choice in the thread and chat details. Keep the temporary directory and its lifecycle internal to the daemon.

Use the runtime ID in the conversation snapshot for file access warnings and `auth_required` guidance. An agent can move while older chats remain visible. For `builtin:pi`, describe its lack of file editing tools and direct operators to Providers. For external runtimes, keep the host file warning and daemon account setup guidance. Explain possible provider charges for both.

### 8. Resolve the workspace on the daemon for each ACP session

Keep the existing `workspace` text field across the API, agent rows and Web and Telegram snapshots. The literal `scratch` cannot collide with an absolute POSIX path. Default an omitted value on creation to `scratch`. Require an explicit value on a complete environment edit. Compare the saved choice for environment changes. The temporary directory can change within one chat without moving the agent. Remove `workspaceRoot` from Pi summaries and stop deriving paths from agent IDs.

Resolve a single absolute `cwd` for the process and ACP setup. For Host path, check the selected directory on the daemon at execution time. Never create or clean it. For Scratch, use `mkdtemp` under the daemon's OS temporary directory just before launching a new session. The ACP ID arrives only after `session/new`. Associate the directory with the conversation, environment revision, runtime binding and returned session ID in private daemon state before prompting. Keep Pi session records and credentials out of the working directory. Pi retains its separate session store and tool restrictions in both modes.

Reuse that directory for warm turns, resume and load, including after process eviction, credential refresh or restart. A confirmed fresh start allocates a different directory even within the same conversation. Remove abandoned allocations and retired Scratch directories only when no longer needed for recovery. Never derive a filesystem path from an opaque ACP ID.

### 9. List models from the agent's daemon

Only the selected daemon may be able to reach the provider. A lookup from Gateway or the browser could reach a different service at the same local address. Use `POST /api/v1/providers/{providerId}/models` with `{daemonId, keyId}` so an operator can request a list before creating an agent. Apply the same origin and access checks as other provider actions. Resolve the saved endpoint, headers and selected credential independently of the model and turn. Keep secrets out of the browser and the list out of persistent storage.

Prepend `agent-gateway.v1.sessions.assistants.models` to the registration offers. Both assistants variants share session, steering and runtime behavior. Gate only the new `providers.models` RPC on the new offer because older peers parse strict frames. Check support on the current registration before resolving secrets. Use the existing management request IDs, concurrency bounds and disconnect handling. Keep the lookup independent of runtime checks, session dispatch and turn replay.

Share URL and header construction with Pi in a daemon helper that does not import the Pi SDK. Strip trailing slashes, preserve the base path and append `/models` once. Send a single GET without redirects or ambient credentials. Abort on disconnect or deadline. Bound the decoded response while reading and check the encoded reply against the management frame limit. Accept a successful JSON response with a `data` array. Validate IDs against the existing model ID schema, reject credential echoes and deduplicate exact values in provider order. Return only `{models: string[]}` or the safe errors in `system/model-provider-api`.

In Add agent and Edit agent use the UI Kit Select for **Model**. Load after the operator chooses a no-key provider or selects the required key. Show the saved ID in Configuration and on opening Edit agent without contacting the provider. Offer **Refresh** in the dialog. Let **Enter ID manually** switch to a UI Kit Input and let the operator return to the list. Keep a single ID in the draft and preserve it across refreshes, key changes and mode switches. Clear it on provider change. Tie results and failures to the latest request for this dialog, daemon, runtime, provider and key. Discard superseded replies, including after switching away and back.

## Risks / Trade-offs

- The OS or container replacement can clear temporary files. Keep the saved Scratch path in private daemon state. If the directory is missing, recreate it empty only at its verified location under the temporary root. Reject unsafe Scratch paths, symlinks, foreign ownership or inaccessible directories with `workspace_unavailable`. Document that temporary files can disappear.
- A trusted daemon can read the selected key in memory during model listing, even if the operator cancels the form. Document this boundary and protect management access. A process boundary alone provides no host sandbox.
- Providers may omit usable IDs or list models that cannot serve Chat Completions. Keep manual entry and never use a successful lookup as a compatibility check.
- A provider may echo credentials in errors. Return safe failure codes and verify redaction with sentinel secrets in persisted files, API responses, logs and process diagnostics.
- External runtimes control context retention and compaction. A fallback text block has user-level precedence and may disappear during compaction. Never reinsert it on recovery.
- Pi dependencies and assets can increase size and startup time. Exercise a real packaged session against a deterministic local endpoint before publication and enforce existing setup deadlines.

## Migration Plan

1. Back up the stopped database and matching secret files. Add provider tables and nullable agent, conversation and session metadata. Preserve all IDs, existing bindings, checks, messages and Telegram routes. Read stored absolute workspaces, including earlier Pi paths, as Host path without rewriting snapshots, advancing revisions or locking chats.
2. Allow both assistants offers through proxies and roll out Gateway and daemons in either order. Verify clean and upgraded service installs, model listing on upgraded pairs, Pi turns with manual IDs on the original assistants variant and external turns across versions. Model listing requires no storage migration.
3. For rollback, stop new Pi and Scratch work and retain the new database, key and daemon state together. Roll back daemons first. Older peers keep ordinary external Host path turns. Restore the matching pre-upgrade Gateway backup only after reconciling later activity and Telegram receipts to avoid lost updates or repeated delivery.
