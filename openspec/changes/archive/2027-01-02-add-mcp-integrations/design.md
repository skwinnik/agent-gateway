# Design

## Context

See [the proposal](proposal.md) for user goals. [The planned tool flow](../../../docs/architecture.md#planned-tools-provided-by-the-gateway) already places remote credentials and authorization on Gateway. Its all-tools grant needs refinement for three levels and default denial. Current ACP setup in `apps/daemon/src/sessions/pool.ts` always supplies an empty list. Pi rejects nonempty lists, streams one completion and saves text-only entries. Those behaviors are explicit in the existing session and Pi specs.

The registered daemon connection carries versioned turn commands, replayable progress and separate management RPCs. The Gateway coordinator commits admission before dispatch and authorizes a prompt after session readiness. Its permission path currently forwards every accepted answer to the daemon. Telegram uses the same durable turn permissions and review claims as Chats.

## Goals / Non-Goals

- Keep one authority for invocation across channels, runtime kinds and reused processes. Preserve existing turn ownership, instruction snapshots, Scratch directories, provider isolation and native approval semantics.
- Support tools on operator-configured remote endpoints. Only the shipped daemon adapter may act as a local MCP server. Exclude arbitrary local executables, legacy HTTP+SSE endpoints, sampling, roots, elicitation, resource fetching, prompts, OAuth flows and per-agent secrets.
- Leave native capabilities and filesystem permissions of external programs under host control. Gateway access levels apply only to the tools it supplies.

## Decisions

### 1. Separate server identity, catalog and assignment

Use additive SQLite tables in the Gateway store. Keep the existing agent and conversation resources stable. A server ID identifies exactly one endpoint configuration, even when two entries point at the same URL with different credentials.

| Record     | Identity                             | State                                                                                          |
| ---------- | ------------------------------------ | ---------------------------------------------------------------------------------------------- |
| Server     | server ID                            | Name, URL, auth mode, sealed credential fields, configuration version, revision and last check |
| Catalog    | server ID and exact remote name      | Tool identity, description, validated input schema and definition version                      |
| Assignment | agent ID and server ID               | Unique link, revision and a fresh identity on reconnect                                        |
| Access     | assignment and current tool identity | Explicit Ask or Allow, with absence interpreted as Disabled                                    |

Persist an empty assignment so a server can be connected before granting any tools. A wildcard would silently enable later discoveries. Bulk edits instead apply to the matching names in the reviewed draft. PATCH replaces its whole explicit selection. Use transactions, unique constraints, a server revision covering membership changes, a catalog revision and an assignment revision. Include revisions on writes, including DELETE via a required revision parameter. Reject stale actions before any mutation and again after asynchronous work. Allocate non-reusable versions to avoid restoring earlier authority after disconnect and reconnect.

Retain choices across display renames and same-URL credential rotation. Invalidate pending approvals tied to changed settings. A new URL requires fresh secrets and clears the old catalog and grants, keeping only the empty links. Successful refresh keeps unchanged definitions, retires removed tools and treats a changed input contract or description as a replacement requiring new access. Compare normalized definitions so object key order alone does not reset rights. Remove dependent access in the same commit as deleting a server or agent. Keep unrelated Telegram reservations under existing rules.

### 2. Keep remote connections on Gateway

Route the operations in [the management contract](specs/system/mcp-management-api/spec.md) through the existing management listener, typed client and OpenAPI. Reuse the provider form's literal header validation and write-only replacement convention, with a separate `mcp.key` via the Gateway vault. Bind ciphertext to server ID, destination and field name. Reserve transport-owned fields including Accept, Origin, Host, framing and MCP protocol headers. Never offer a selector for named keys. Clear incompatible draft and stored fields when changing auth modes.

Use a maintained TypeScript MCP implementation for [Streamable HTTP](https://modelcontextprotocol.io/specification/latest/basic/transports/streamable-http), tool schemas and local stdio. Bundle required code in the owning apps. Exercise negotiated protocol compatibility with deterministic fixtures, including an initialize-based endpoint. Disable automatic OAuth discovery, redirects, automatic call retry and legacy transport fallback. A direct daemon-to-remote design would disclose the shared secret and bypass revocation.

Only management writes can set a destination. Require a trusted management listener, protect connected internal networks with outbound policy and document HTTPS for credentials. Reject link-local metadata destinations and unsafe address changes at connection time, including through DNS. Never fetch server-provided URLs, icons or remote schema references. Treat returned text as untrusted data and reject credential echoes before persisting or forwarding it. See [MCP security guidance](https://modelcontextprotocol.io/specification/latest/basic/security_best_practices).

Save settings separately from discovery so temporary failures remain repairable. **Check** validates discovery against saved settings and records the outcome. **Refresh tools** also publishes the full list. Offer refresh on first save. Bound discovery to 15 seconds, 1 MiB decoded across all pages and a finite page count. Validate schemas without remote resolution, coercion or unbounded work. Fail atomically on duplicates, loops or invalid data. Retain the last successful list on failure. Mark it stale after a failed refresh or credential change, allow retry and never infer new permissions from upstream annotations. Use independent remote exchanges for discovery and each invocation to avoid sharing state across agents. Support bounded text and structured JSON results, returning a safe failure for unsupported content.

### 3. Supply a session catalog over the existing daemon connection

```text
Pi or external ACP program
        | MCP stdio
        v
Shipped adapter --> daemon session --> authenticated WSS --> Gateway
                                                               |
                                                       check current grant
                                                               |
                              +--------------------+-----------+----------+
                              |                    |                      |
                          Disabled                Ask                   Allow
                              |                    |                      |
                            deny          one-time approval               |
                                                   |                      |
                                                   +--> revalidate <------+
                                                            |
                                                     Streamable HTTP
                                                            |
                                                       MCP server
```

Prepend `agent-gateway.v1.sessions.assistants.models.mcp` to registration. Extend capability predicates, including the current equality checks for model listing on both peers. Keep older frame schemas and enrollment unchanged. Check effective tools before committing Web and Telegram admission, queue promotion, dispatch and confirmed fresh context. Keep an empty effective catalog compatible with earlier peers.

On the new variant include an opaque catalog reference on start and continuation when needed. Use bounded, paged `mcp.list` and correlated `mcp.call` requests from daemon to Gateway with a separate ID namespace and schemas. Route these messages before the existing session and management parsers. Keep each encoded frame within the existing 256 KiB session bound, with pages sized by encoded bytes. Reject a single oversized entry during discovery. Limit aggregate catalogs and simultaneous exchanges, reserve room for cancellation and heartbeats and avoid putting entire schemas in the start frame. Never send external MCP credentials, endpoint settings or permission overrides in these requests.

Produce stable model-safe aliases from a short readable server prefix, tool name and unique identity suffix. Bound names for Pi's provider, detect collisions after normalization and retain an explicit map to server and tool identity. Never parse a model string as a destination. Build the map from the stored conversation's agent and the reviewed catalog, and bind it to the execution owner and session. A warm process may keep its original declarations. Intersect them with current rights on every call. A new setup, including resume or load, always requests fresh entries. Explain that new tools can require a new chat for a running program that cached the old list. Forcing eviction to refresh a list could lose context on programs without native recovery.

Use one daemon-owned stdio adapter for both runtimes, since [ACP v1](https://agentclientprotocol.com/protocol/v1/session-setup#mcp-servers) makes HTTP optional. Invoke the installed Node executable and a fixed internal mode of the bundled daemon entry. Resolve the matching TypeScript entry in development. This keeps the adapter in the staged service distribution without installing a helper from the network. Bind its private Unix socket to an owner-only directory and a random per-session capability delivered via adapter environment, never command-line secrets. Validate the session on every local request, isolate concurrent slots and close the socket, invalidate the capability and reap helpers on setup failure, eviction or shutdown.

Allow listing during setup against the provisional owner. Activate calls only after Gateway commits readiness and authorizes `sessions.prompt` for the actual binding. The daemon associates calls with this live prompt and clears that association at its end. Never attach a previous turn's response to a new one. On an empty selection keep `mcpServers: []`. Preserve the existing initialize-only runtime check.

### 4. Authorize and resolve calls at Gateway

Keep MCP exchanges outside the replayable turn stream. Validate the current registration, execution owner, session binding, turn phase, original route, issued handle, current tool identity, level and schema before accepting an invocation. Reject duplicate invocation IDs in that execution. Maintain bounded per-turn call records across reconnects for deduplication, without raw request or result bodies. A stale registration or vanished authorization cannot establish a new call.

- **Disabled** or missing fails before any upstream request.
- **Allow** goes through the final access check directly.
- **Ask** creates a Gateway-owned permission record with a new permission ID, a safe server and tool identity, a reviewable rendering of the exact arguments and only `allow_once` and `reject_once`. Retain the immutable execution arguments and authorization versions in memory. Refuse incomplete, unsafe or oversized reviews. Keep details confined to pending reviews and clear them on resolution.

Use a distinct origin for Gateway-created decisions that incoming ACP events cannot set, claim or resolve. Reuse the turn permission transaction, expiry, SSE updates, Telegram claim hook, protected review links and current reviewer checks. Resolve the matching local waiter after commit. Only native runtime decisions take the existing `sessions.decide` path. A native prompt can still precede Gateway review. Trusting that prompt as consent would let an external program skip Ask by omitting it.

Immediately before sending a tool request, recheck all authority and versions, including any intervening changes while waiting or preparing the remote exchange. Execute only the immutable reviewed payload. A later upgrade to Allow cannot release a pending Ask. Close invalidated reviews and suppress obsolete callbacks on denial, timeout, policy change, Stop, route loss, disconnect or restart. Reconcile turn progress independently. Never automatically resume an orphaned invocation or transfer its approval. Abort unfinished I/O where possible. After possible dispatch report uncertainty on loss of a conclusive reply. Keep the existing turn limits, cap review by the five-minute choice deadline and bound remote execution by the remaining turn time and a separate request timeout.

### 5. Extend Pi only at the model and session boundaries

Accept zero or one matching daemon adapter in Pi. Validate the exact descriptor against the trusted bootstrap on descriptor 3 before launching the fixed helper with literal arguments and a minimal environment. Exclude provider credentials from the helper. Reject extra commands, environment overrides and arbitrary endpoints. Continue to bypass extension discovery, system files, native tools and shell access.

Extend the existing streaming provider call to include only the filtered tool schemas. Assemble complete model tool calls by ID, validate before dispatch and process them in provider order, returning correlated tool results to the next completion. Use a finite round budget and the existing stop reasons. Emit normal ACP progress once per model tool call and preserve distinct assistant text blocks around it. Keep raw payloads out of transcript updates. Link model requests, local MCP work and review waits to the same cancellation signal.

Teach private session restoration to accept complete, matched assistant call and tool result groups alongside existing text entries. Commit coherent groups, handle interrupted calls without reissuing them, keep pairs together across compaction and never offer tools to the summary request. Native load replays only historical visible text. The existing text-only path remains available without access. Replacing Pi with the full coding agent would activate unrelated host behavior.

### 6. Keep bot and tool navigation independent

Preserve `#/agents/{id}`, `?bot=...` and `?tab=config` links, with Gateways as the default. Load only the data needed by the active tab. Keep Telegram return links and manager actions on Gateways. On `?tab=integrations`, keep **Connect** right-aligned and remove the persistent **Manage MCP servers** shortcut. Keep each server name linked to its settings and offer registration inside **Connect** when no eligible server remains.

Reuse UI Kit controls for inputs, disabled OAuth selection, access selectors, dialogs, tables and actions. Scope drafts by agent, assignment and revisions. Ignore late responses after switching pages. Show a reload action on conflicts and preserve a failed edit for review.

### 7. Separate server checks, tools and agent access

The list at `#/integrations/mcp` needs only **Server**, **Status** and **Tools**. Map the last check to **Passed**, **Failed** or **Unchecked**. Use the inline badge from Daemons in the table and the framed badge from agent details beside the server name. Omit check times in both views. Use the saved `toolCount` and `freshness` for **Tools**. A check can discover a different count without publishing it. Distinguish an unloaded list from a saved zero. For stale lists, place a warning icon with a tooltip beside the count.

Follow the Telegram bot page in `telegram.tsx`. Keep the server name, status, **Check** and the **Delete server** icon above `DetailNavigation`. Match the agent header's icon-only delete button. Existing `#/integrations/mcp/{id}` links open **Configure**. Append `?tab=agents` for **Agents** and scope the tab to the server route in `navigation.ts`. Preserve the breadcrumb back to MCP, browser history and the affected-agent warnings during credential changes and deletion.

- Share the **Basics** layout with agent configuration. On **Configure**, show the server name, URL and authentication in labelled rows. Keep **Edit** in the **Basics** heading. Wrap header names below the authentication method and keep secrets hidden.
- Show a pending state during the check and place failure guidance and retry directly below the header on either tab. Keep **Refresh tools** and its own recovery action beside the saved list on **Configure**.
- Store the operation with the last check so retry still works after a reload. A stale catalog can survive a failed check, and a first refresh can fail before any tools are saved. For older results without an operation, retry the connection check to leave the catalog unchanged.

On **Agents**, follow Telegram's compact rows using the UI Kit table, `AgentIdentity`, `listLabels` and `AgentStatus`. Use the server's agent IDs for membership and load the agent directory on this tab for names and readiness alongside the dashboard's daemon state. Link each row to `integrationsLink(agentId)`. Keep readiness help independent of row navigation. A directory failure offers retry on **Agents** and leaves **Configure** usable. No management API change is needed.

### 8. Keep form controls and values in reading order

In `agent-mcp.tsx`, follow the connection summary in `agent-gateways.tsx`. Group each access level and its count as a baseline-aligned `dt` and `dd` pair in a compact description list. Use muted labels and semibold tabular numerals. Wrap between pairs and keep the stale catalog warning separate.

In the provider add and edit dialogs, follow `mcp-dialog.tsx` by rendering **Add header** after the mapped rows. This keeps keyboard and visual order aligned without changing the 16-header limit or saved-value handling.

Apply the grouping rule in `domain/dashboard-layout` to server summaries and assignment dialogs. Give an action and its target a readable title or separate elements. Test the meaning and placement of each value so changing the separator alone cannot satisfy the check. Preserve punctuation inside supplied names.

## Risks / Trade-offs

- A tool definition can keep its name while changing behavior. Treat changed published definitions as new, require explicit selection again and document that trusted servers can still change behavior invisibly.
- One shared account grants the same upstream identity to all allowed callers. Surface affected agents before replacement or removal and remind operators to review Telegram audiences and approvers before granting writes.
- Tool data can contain private information or misleading instructions. Limit returned content, keep secrets out of the model, confine arguments to protected reviews and document that tool results may reach the selected model and influence its answers.
- An external program can ignore a supplied server or ask for approval twice. Fail visible setup errors, retain independent runtime controls and verify end-to-end execution with an actual stdio client fixture. Initialization alone does not demonstrate tool use.

## Migration Plan

1. Back up the database and existing private keys. Add empty MCP tables and permission origin metadata with legacy permissions classified as runtime requests. Create `mcp.key` on first secret write and include it in protected backups. Leave agents, chat revisions and Telegram records unchanged.
2. Upgrade Gateway, allow the new WSS offer through proxies and upgrade daemons before enabling tools. Verify listing, a denied call, a reviewed call and an allowed call on each runtime. Check existing no-tool sessions and fallback to the prior protocol.
3. To roll back, disable grants and drain in-flight reviews and invocations. Check uncertain side effects externally. Preserve the matching database, keys and private session data. Older Pi builds cannot read tool-bearing histories. Retain the compatible daemon for those chats or start new chats on the older build. Never replay calls or reset stored history automatically.
