# Agent Gateway architecture

Agent Gateway connects to daemons on remote hosts. Each daemon manages
**Runtimes**, saved definitions for launching ACP programs.

An **operator** is a person who manages Agent Gateway through its dashboard,
management API, or CLI. Operators can configure runtimes, check ACP
compatibility, bind gateway **Agents** and run them in durable Web conversations.

The gateway handles channel routing and access to integrations.
Telegram is the first external channel. The diagram and component
responsibilities below include these planned features.

## Components and connections

```text
Telegram <--> gateway <========= WSS =========> daemon <--- ACP ---> ACP program
                 |                                |                    |
             MCP clients                   Local MCP server <--- MCP --+
                 |
          External MCP servers
```

The diagram shows one host. Many daemons can connect to the same gateway.
Each daemon opens an outbound secure WebSocket (WSS) connection, so the host
needs no public listener. The connection carries requests in both directions.
The gateway sends work to the daemon, and the daemon sends tool calls back to
the gateway.

| Workspace path      | Responsibility                                                                                                                               |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/gateway`      | Runs channel adapters, resolves routes, checks access, stores conversations, tracks connected daemons, and connects to external MCP servers. |
| `apps/daemon`       | Runs in the foreground or as a background service, manages runtimes, launches ACP programs and provides session tools.                       |
| `packages/protocol` | Defines the shared, versioned contract for messages between the gateway and daemon.                                                          |
| `packages/ui-kit`   | Provides shared React controls and the dashboard theme.                                                                                      |

The gateway acts as the client from the user's perspective. The daemon is the
[Agent Client Protocol (ACP) client](https://agentclientprotocol.com/protocol/v1/transports)
that launches each local ACP program and communicates with it over stdio.

### Dashboard UI

Import controls from the private workspace package, for example
`import { Button, Select } from "@agent-gateway/ui-kit"`. The gateway owns
routing, data, interaction state and chat highlighting. See the
[UI Kit examples](../packages/ui-kit/README.md) for controlled fields.

In the application's Tailwind entry, load Tailwind, tw-animate-css and
Geist once, then add `@import "@agent-gateway/ui-kit/theme.css";`. The theme
registers the component sources with Tailwind relative to the stylesheet.
Both entry points resolve to source during development and tests. Vite
bundles the UI and generated CSS with the gateway dashboard for release.

### Dashboard previews

Run `pnpm storybook` to review the dashboard without services. Storybook
replaces the management client with a [local session](../apps/gateway/src/catalog/session.ts)
and serves no management API. Each visit creates fresh data from typed
[fixtures](../apps/gateway/src/catalog/fixtures.ts) shared with the component
tests. An unsupported action fails locally. Switching stories discards edits.

Choose **Backend (story default)** in the toolbar to use each story's starting
connection. Open [Pages / Daemons / List / Loading](http://127.0.0.1:6006/?path=/story/pages-daemons-list--loading)
on the default port. Select **Disconnected** to see an initial failure
before any records arrive. Switch to **Connected**, filter
to online hosts and disconnect again. The last rows stay visible with a
stale data warning. Reconnect to restore updates without clearing the filter.
Backend overrides and the viewport persist when you switch stories.

Give each screen, tab or dialog its own `*.stories.tsx` beside the feature.
Choose the screen visible on opening, even if another feature supplies the
data. Use the [page helper](../apps/gateway/src/catalog/page.tsx) to mount
the dashboard. The [Daemons list](../apps/gateway/src/daemons-list.stories.tsx)
and [Runtimes](../apps/gateway/src/components/runtimes.stories.tsx) have
separate titles. The list reuses one data builder across states.

```tsx
import { page } from "./catalog/page";
import { daemonFixtures } from "./catalog/fixtures";

export default { title: "Pages/Daemons/List" };

function data() {
  const { online, pending, offline } = daemonFixtures();
  return { daemons: [online, pending, offline] };
}

export const Populated = page({ data });
export const Loading = page({ data, backend: "Connecting" });
```

For another screen, supply its hash in `route`. Return typed client
`responses` from `data` for the reads and actions the example uses.
Use `prepare` to open a dialog or wait for a loaded conversation before
applying a connection override. Change shared records in `src/catalog`
under the gateway workspace and keep one-off examples in their story file.

Declare the usual state first, then variations, loading and failures. For
example, when [model search](https://github.com/skwinnik/agent-gateway/issues/40)
lands, add **Filtered models** and **No matching models** to the existing
[Add agent stories](../apps/gateway/src/components/agents-add.stories.tsx)
under `Pages/Agents/Add agent`. Keep **Untouched** first. Place both search
variants after **Manual model ID** and before **Model list loading** and
**Model list failed**. Set `name` explicitly for sentence case and acronyms.

### Daemon CLI

Start with the [command registry](../apps/daemon/src/commands/index.ts).
Each file in that directory declares one Commander command, its help text and
its action. For example, [run.ts](../apps/daemon/src/commands/run.ts) and
[setup.ts](../apps/daemon/src/commands/setup.ts) share the same
[connection flags](../apps/daemon/src/launch-options.ts). The hidden
[service command](../apps/daemon/src/commands/service.ts) is the entry point
for launchd and systemd.

[cli.ts](../apps/daemon/src/cli.ts) creates an [Awilix container](../apps/daemon/src/container.ts)
for each invocation and disposes it on exit. Resolve `services.daemon` inside
the action so help and version requests can skip the OS account lookup.
The [daemon service](../apps/daemon/src/daemon.service.ts) connects the actions
to the daemon loop, installer and service controls.

## Gateway management

Every dashboard operation and option must ship with a documented, versioned
public API in the same release. The dashboard uses that API, so external clients
can perform the same operations without a browser session or local CLI.

```text
Dashboard and external clients
          |
          v
Management HTTP listener (/api/v1) ---+
                                      v
CLI --- private admin.sock ---> Daemon operations ---> SQLite
                                      |
                                      v
Hosts --- WSS listener -------> Live registrations
```

One gateway process owns the database and live registrations. It combines
stored identities with current registration details for CLI status, HTTP
reads and event snapshots. The management listener defaults to loopback
and has no login. Anyone with access can create and permanently delete
daemons, read transcripts and workspace paths, and run software as connected daemon accounts. The WSS listener
authenticates daemon connections independently.

The dashboard deletes a daemon through `DELETE /api/v1/daemons/{daemonId}`.
One SQLite transaction removes the record, key digest and setup token digest,
marks dependent agents unavailable and locks their conversations.
After it commits, the gateway closes all authenticated sockets for that ID
and publishes one collection snapshot without it, even for a pending or
offline daemon. The host retains its service and configuration. Only the
private CLI offers revocation, which preserves the ID, and replacement
commands for existing records.

### Runtime management

Management access permits executing software as a connected daemon's
account. Protect the whole HTTP listener. The gateway forwards discovery,
configuration and check requests over the current authenticated WSS
registration. It keeps runtime settings out of SQLite and daemon snapshots.

Enrollment uses `agent-gateway.v1`. Registration connections offer the session variants in [negotiation order](#connection-and-registration), followed by `agent-gateway.v1.runtimes` and `agent-gateway.v1`. Authentication and
registration retain the original 4 KiB contract. Only after acknowledgment
on the extension can the gateway issue `runtimes.*` JSON-RPC requests. Up to eight
requests per socket use independent IDs, with a 1 MiB reply ceiling and a
100-second gateway deadline. A lost reply leaves the outcome unknown.
Replacement, revocation and shutdown discard outstanding calls without replay.

The host runs the same operations through a private `runtimes.sock` or directly
under the daemon process lock when stopped. The daemon stores launch definitions
in `runtimes.json` and serializes edits with `runtimes.lock`. The process
lock remains `runtime.lock` across daemon versions. A confirmed save requires
successful ACP v1 initialization within a 90-second budget and an unchanged
file revision. Each check releases its process
group without starting a session or establishing provider access. The daemon
keeps the most recent result per runtime in a private `runtime-checks.json`
file keyed by a fingerprint of the ID and launch definition for external programs, or by build identity for Pi. The dashboard
and CLI read these results with the runtime list. Live sessions initialize independently of these checks.

## Gateway agents and conversations

Each agent selects one configured runtime by `(daemonId, runtimeId)` and
a workspace, either `scratch` (the default, shown as **None**) or an absolute POSIX path (**Host path**). The gateway validates a new binding against
the current registration's runtime list without inspecting files or launching
a program. Several agents can use the same runtime.

A **Conversation** stores its own ID, source, title and ordered messages in
`gateway.db`. Its immutable snapshot records the original daemon ID and name,
runtime ID, workspace and agent environment revision. The display name comes
from the agent, whose last name survives deletion. A Web send requires an
available, live agent at the original revision and no permanent lock. The
gateway checks this when it commits a live turn and its user message,
assigns the initial title and updates activity. Only the legacy messages
endpoint adds a simulated pair. Other sources allow inspection only.

| Event                                                        | Agent availability and revision | Existing conversations                     |
| ------------------------------------------------------------ | ------------------------------- | ------------------------------------------ |
| Rename agent                                                 | Unchanged                       | Show the current name and keep permissions |
| Change daemon, runtime or path                               | Available at the next revision  | Lock with `environment_changed`            |
| Delete agent                                                 | Retain a tombstone              | Lock with `agent_deleted`                  |
| Delete daemon                                                | Unavailable                     | Lock with `daemon_deleted`                 |
| Confirm runtime removal or observe absence in a current list | Unavailable                     | Lock with `runtime_deleted`                |
| Explicitly repair a lost binding                             | Available at the next revision  | Only new chats can accept messages         |
| Disconnect, rotate credentials or fail a check               | Unchanged                       | Keep permissions                           |
| Archive, restore or rename a chat                            | Unchanged                       | Only organization metadata changes         |

The first lock reason and snapshot survive all later changes, including a
return to an earlier path. Archived chats follow the same rules and stay
archived until manually restored. A local removal followed by recreation
between successful lists is invisible to the gateway.

## Telegram channels and routes

Each bot owns one encrypted credential, polling cursor and receipt log. Each
bot and agent pair owns its enabled state, activation time, access, response,
steering and review rules. The
gateway first selects a private user's connection across all private threads,
or the exact group topic before the group's All topics assignment. Disabled
and unavailable owners keep their assignments. Authorization then uses only
the selected connection, including for commands and delayed work.

Bot Management Mode is a separate, explicit role. The gateway checks the
same account with `getMe` and changes only `can_manage_bots` when needed.
A manager can read and revoke linked bots' credentials. This authority gives
neither the manager's audience nor the reported creator access to an agent.
Disabling the role suspends the links. Local manager deletion removes the
links and requests but leaves each child account and its history intact.
Local deletion cannot revoke authority in Telegram.

The startup transaction adds empty SQLite tables for roles, links, requests
and rotation markers. Reopening a current account preserves its JSON,
sealed credential, permissions, history, receipts and cursor. A failed
migration rolls back the tables with the rest of the upgrade. To roll back, stop writes and let outstanding requests settle.
Switch the gateway and dashboard together with the current database and
matching `telegram.key`. The previous development build exposes manual
recovery again. Before reverting to a version without management support,
disable managers. Recheck roles and links after upgrading again. Restoring
an old database can replay updates and cannot restore a revoked token.

The first enabled connection starts a shared reader. Disabling or removing
the last enabled connection returns the bot to idle. While idle, the reader
runs for pending discovery codes or an opted-in manager. Each connection rejects messages
sent before its latest activation, even when another connection kept polling.

The reader checks management capability separately from ordinary health.
For example, a `managed_bot` update can match a request, the next
`/connect` can match directory discovery and a third message can start an
authorized turn. All three advance one cursor. Each handler commits its
effect with its own receipt. A replay cannot repeat the effect.
`managed_bot_created` service messages never enter these flows.

A creation link carries editable suggestions. For five minutes, the gateway
matches a bot username without regard to case under one manager and revision.
A conflicting identity invalidates the match. The operator must confirm the
observed bot and creator IDs. The gateway retrieves the token, verifies the
bot and username, then rechecks the match before committing the idle
account, relationship and confirmation together. A manager edit invalidates
live requests. Terminal results drop candidate data and remain available
until 24 hours after expiry for clients recovering a lost response.

For an existing link, a different reported user ID pauses all connections
in one revision and leaves their assignments reserved. The warning persists
until explicit enablement or unlinking. An unchanged ID proves no ownership.

The gateway stores a shared Telegram directory in SQLite. Users and groups
have separate ID keys. A topic belongs to a group and uses the pair of chat
and topic IDs. The directory starts empty, including on an existing gateway.
Rules store IDs independently and the gateway checks permissions on each
connection. Names are display labels.

The same bot reader matches both kinds of setup command. Directory
discovery works before any agent exists. Confirmation saves the observed
identity and consumes the code in one transaction without advancing the bot
revision. Connection discovery uses a separate challenge bound to the bot
and agent. Only the matching connection PATCH can consume that challenge.

One active SQLite mapping binds a bot, chat and actual topic to a
conversation and its original agent snapshot. General and the threadless root
have separate keys. Each group topic shares one queue and session, with numeric sender
IDs on prompts. The receipt, input and routing decision commit together before
dispatch. Promotion checks the original sender and binding again. Control
requests use the live binding while external text submission remains Web-only.

Reassignment, permanent locks, removal and idle reset retire a mapping.
Pending decisions and queued work cannot cross into a replacement. Disabling
a connection abandons its work while retaining eligible history. Rotating a
token for the same bot preserves the mapping and polling position.

Only unlinked accounts accept manual token changes. Rotation checks the
child and manager revisions, verifies the immediate manager and commits a
unique operation marker before calling `replaceManagedBotToken` once. A
definite refusal clears only that marker. Success requires a different
token verified for the same bot. The transaction rechecks the operation,
link and revisions, seals the token at the next generation, advances the
child revision and clears the marker.

After an ambiguous result, failed verification or failed commit, the
gateway keeps the saved credential and reports uncertainty. It removes the
matching marker and advances the attempted revision together, invalidating
pending setup requests. An intervening edit already made the request stale.
If that transaction fails, the marker prevents another dispatch. Startup
reconciles surviving markers in the migration transaction using the same
revision check. Reopening the database again has no effect. Only a fresh
explicit request can revoke the current token.

A Telegram 401 for a stored credential during reader startup (`getMe` or
`getWebhookInfo`), polling or outbound delivery stops that reader. A linked
bot with active demand waits for its immediate manager to become ready.
Concurrent rejections share one `getManagedBotToken` lookup per credential
generation. Registration has its own lookup. Readiness probes, candidate
checks, manager events, local validation and other failures cannot start
synchronization. No lookup confirms a revocation.

The gateway rejects an unchanged token, verifies the same bot and checks
the generation, link, both revisions, manager readiness and demand again
before installation. A successful rotation supersedes the lookup. Transient
failures get at most two retries with polling backoff and Telegram's retry
delay. An immediate rejection of the synchronized credential stops the
reader until intervention. Shutdown and configuration changes cancel stale
work.

The shared reader restarts only for enabled connections, pending discovery
or management. The latter two leave ordinary polling idle. Credential changes
preserve the cursor, receipts, activation times, assignments, eligible
history and paused reviews. A rejected send fails, an interrupted send has
an unknown outcome and neither is replayed. Synchronization never repeats a
reaction, decision or agent turn.

### Live Telegram replies

The gateway records each accepted text chunk, tool change or confirmed
correction in the same transaction as the turn checkpoint. A new Telegram
turn gets a live delivery record at admission, including queue promotion.
The first event for each reply or series of tools sets its position. Tool
updates patch their original line by call ID. The public line contains
only the action type and status. Permission details use the review flow.

Each visible part has one outbox row. A revision tracks changes to the
desired text while the bot sends or edits an earlier version. Only a
confirmed send supplies an edit target. The worker checks access before
dispatch, keeps explicit rate-limit delays and records interrupted
operations as unknown. A failed part blocks dependent continuations.
Independent later replies can still reach the original chat and topic.

Startup adds the live delivery tables in the schema transaction. Turns
already open at upgrade keep final-only delivery. The gateway preserves
existing delivery rows and reviews without sending old history.

Before rolling back, pause incoming requests, let live work finish and
drain the outbox. Check **Chat details** for pending or in-flight deliveries.
An older worker can interpret a pending edit as a new message. Stop the
gateway only after the drain and retain the current database and matching
key. Never replay an uncertain send to clear the queue.

### Telegram routes

A **Channel** is a configured connection to a messaging service. Each Telegram
bot account is a separate channel with its own credentials. A **Route** matches
an incoming message on a channel to an **Agent**, the platform's logical assistant.
The channel adapter handles service-specific identifiers and message formats.

For example, one Telegram bot account can serve several assistants in the
same chat. A second account can reach one of those assistants independently.

| Channel           | Chat | Topic | Agent     |
| ----------------- | ---- | ----- | --------- |
| Personal Telegram | -100 | 10    | Developer |
| Personal Telegram | -100 | 20    | DevOps    |
| Work Telegram     | -200 | 30    | Developer |

Future agent settings include instructions and tool grants.
For example, Developer and DevOps can share
`codex-work` on the same daemon. Developer might work in the application
repository with read-only tools while DevOps uses the infrastructure
repository with deployment tools. The first release has no runtime switching,
load balancing or automatic fallback.

The daemon resolves a runtime ID to a command, arguments and environment.
Several IDs can launch the same program with different settings. Provider
credentials stay on the host.

## Pi model selection

The agent form requests `POST /api/v1/providers/{providerId}/models` with the selected daemon and key IDs. A no-key provider takes a null key ID. Gateway verifies ownership and checks the current registration for model listing before decrypting credentials. The `providers.models` RPC shares the management connection's request IDs, concurrency limit and disconnect handling. It never uses the local runtime socket or the turn replay buffer.

The selected daemon sends one `GET` to the provider's base path plus `/models` with Pi's literal headers. This can deliver credentials before the agent is saved. The daemon rejects redirects, bounds the decoded response and WSS reply to 1 MiB each and aborts the lookup after 15 seconds or on disconnect. It returns distinct, valid `data[].id` values in provider order or a safe error. Listing never launches Pi, opens a workspace or sends a prompt.

Model choices live in the dialog. A change of provider clears the key and model. A change of key refreshes the list and keeps the model ID. Saving checks references and ID syntax independently of listing, so manual IDs and existing bindings work when the provider omits a model or lacks the endpoint.

## Session execution

Gateway stores provider metadata and sealed values separately from the owner-only `providers.key`. A Pi agent selects one provider, a named key (or null for no-key auth) and a model. Pi session records live in private daemon storage under `pi-sessions/<conversationId>`, independent of the working directory.

Every runtime receives the conversation's workspace choice. Both assistants variants support `scratch`. Earlier connections can still run external programs with absolute paths and no Gateway instructions. Gateway rejects unsupported turns before saving the input. Existing paths, including earlier Pi paths, keep their original revisions and sessions.

The daemon checks read and traversal access to Host paths at launch. For Scratch it allocates an owner-only directory under the OS temporary directory per new ACP session. Child launch and ACP setup use the same path. Private daemon state associates it with the daemon, conversation, environment revision, runtime binding and session ID. Warm turns, eviction, credential refresh and restart preserve this association. If the directory is missing, the daemon recreates it empty at the verified path. A substituted directory fails with `workspace_unavailable`. Failed setup discards a new allocation. A confirmed fresh session gets a new directory and the daemon removes the retired one after Gateway authorizes the prompt.

Web and Telegram creation copy the current instructions, including absence, in the same transaction as the conversation. Older chats retain an absent snapshot. Both assistants variants can carry a snapshot or Pi settings. Gateway checks compatibility and the encoded 256 KiB frame before committing admission. It resolves the selected credentials at dispatch and again on confirmed continuation. Steering and reconciliation use only the existing session and owner.

The daemon launches the bundled entry with Node and sends its initial settings through inherited descriptor 3. ACP uses stdin and stdout. Pi sends streaming Chat Completions requests directly to the configured endpoint with only session tools and no host discovery. An idle process with an outdated settings version retires before native recovery. The binding fingerprint covers the logical runtime and storage generation, so key rotation and compatible builds preserve history.

Live ACP support determines how the daemon sends instructions. Native sessions receive a single system block on new, resume and load. A session without support receives a separate first text block on its first prompt. The daemon records the delivery method alongside binding evidence. Recovery respects the original method, suppresses replay and fails before prompting if native instructions can no longer be applied. A confirmed fresh session repeats the original setup with the pending input. A new conversation takes a new snapshot.

SQLite adds execution records on startup. Existing messages keep their IDs
and Demo flags. A migration creates no session for old history. A unique
request ID per conversation makes an identical submission return the stored
turn. One unfinished turn and one current session are allowed per conversation.

| Event                   | Conversation and session behavior                                                                                                                                                                      |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| First live send         | Commit the user message and turn before dispatch. Create a session in the original workspace with its scoped MCP server list.                                                                          |
| Next send               | Recheck the local runtime and reuse the conversation's process. After eviction, prefer native resume, then load if resume is unavailable. Ignore replay during setup.                                  |
| Definitive context loss | Wait up to five minutes for a decision. A confirmed replacement retires the old session and records a boundary before the pending message in one commit. The chat’s original instructions still apply. |
| Temporary setup failure | Preserve the saved binding. Record the failure without sending the prompt.                                                                                                                             |
| Stop or permanent lock  | Invalidate choices in the transaction. Cancel the original work after commit. Before readiness the turn stays unsent. After readiness wait for the real result or record uncertainty.                  |
| Prompt result           | Retain the exact stop reason, ordered message references and tool patches, even for an empty answer.                                                                                                   |

The daemon keeps the definition fingerprint and a random binding ID in
owner-only storage. Only the ID crosses WSS. Each process belongs to one
conversation. The daemon keeps up to four live processes, evicts idle ones
first and retires them after 15 minutes. Setup has 90 seconds and a turn
has 30 minutes. Each ACP frame is limited to 1 MiB. The daemon caps stdout at 16 MiB
per setup or turn, including ignored notifications, and stderr at 1 MiB.
Stop allows five seconds
for a final response before the daemon reaps the process group.

## Tools provided by the gateway

Gateway connects to saved Streamable HTTP endpoints and seals their credentials
with a separate `mcp.key`. A server can have several agent assignments. Only
explicit Ask and Allow choices grant access. Refresh compares definitions and
retires grants on removed or changed tools. Test connection leaves the catalog
untouched.

1. Gateway checks registration capabilities before admitting a turn. A start
   or confirmed continuation carries an opaque catalog ID for enabled tools.
2. The daemon fetches bounded pages over the authenticated WebSocket. The
   catalog maps model-safe aliases to opaque handles. The Gateway keeps the
   exact remote name and destination. Each new, resumed or loaded session
   gets one bundled stdio adapter or an empty list when no tools are enabled.
3. A private Unix socket and per-session capability isolate the adapter.
   Listing works during setup. Calls require an authorized prompt on the
   matching execution and session. A warm process can retain its original list.
4. Gateway checks the original route, current assignment and input schema.
   Ask requires one decision per invocation. Native runtime approvals remain
   independent. Gateway rechecks authorization before sending the request
   with the current credentials.
5. The response returns only to the requesting execution. Calls and results
   stay outside progress replay. Losing a reply after dispatch leaves the
   outcome uncertain. Recovery never repeats a call.

External programs retain their own tools and operating system permissions.

## Protocol and recovery

On macOS, `setup` installs a per-user LaunchAgent without elevation. It
runs in the user's graphical session, independently of the SSH connection,
and starts at desktop login. On Linux, `setup` installs a systemd system
service that starts at boot under the installing user's account.

The gateway provisions a stable daemon ID. Foreground `run` and service
`setup` share one per-user configuration and the same JSON-RPC 2.0 protocol.
Both use outbound WSS. The host applies local proxy headers to each opening handshake, including reconnects.

### Development worktrees

The root `dev:gateway` and `dev:daemon` scripts run the checkout's TypeScript
entry points. The `dev` alias starts the gateway alone with the dashboard.
Vite handles dashboard assets and hot updates on the management listener.
The gateway serves the API directly. Each listener tries its previous
loopback port, initially 8080 for management and 8444 for WSS. On a conflict
the OS assigns a free port. The gateway prints the addresses after binding.

The private `@agent-gateway/development` package resolves the checkout root,
state paths and short Unix socket paths. Gateway data lives in `.dev/gateway/`.
The default daemon owns `.dev/daemon/` and manual daemons own separate
`.dev/manual/<id>/` directories. This scopes SQLite locks, credentials and
runtime definitions while retaining the account's home for ACP processes.
Both Vite servers exclude private state. The standalone development UI uses
the live management address unless the developer explicitly sets a target.

After taking its locks, the default daemon requests a single-use token
through the worktree's private admin socket. The store reserves one ID in
the same transaction. An interrupted exchange requires an explicit replacement
for the reserved ID. Manual commands carry the checkout path, expected ID,
WSS URL and token. Both paths use the normal enrollment and registration
protocol. The built gateway's `serve --dev` flag selects the bundled daemon
and keeps regular account storage and service support.

Every worktree gateway start generates a fresh TLS key in memory. Before
each connection the daemon queries its own admin socket for the bound
endpoint and certificate fingerprint, checks the private copy of the
public leaf and verifies the peer. A port change only updates the daemon's
saved URL after successful registration. See the [two-terminal workflow](../public-docs/daemon-setup.md#use-the-local-daemon-build).

### Connection and registration

For direct loopback development, the gateway shares its public leaf certificate
through its owner-only directory. The daemon under the same OS account reads
the file for the specific WSS host and port on each connection. TLS still
checks the hostname and validity period, and the peer must present the exact
certificate. Remote endpoints use the normal trust store.

Enrollment (`daemon.enroll`) exchanges a single-use token for the ID and a
revocable key. The host saves them with the endpoint and optional headers.
On a separate connection, each launch or reconnect authenticates with the
key (`daemon.auth`) and registers the daemon version and OS (`daemon.register`).
Only a live, acknowledged registration counts as online. Setup and registration
require no runtimes or workspaces.

Enrollment offers only `agent-gateway.v1`. Registration offers the following
protocols in order. The gateway chooses the first one both peers support.

| Protocol                                            | Available after registration                                                                          |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `agent-gateway.v1.sessions.assistants.models.mcp`   | Live conversation Debug, model listing and scoped MCP exchanges                                       |
| `agent-gateway.v1.sessions.assistants.models.debug` | Model listing and live conversation Debug                                                             |
| `agent-gateway.v1.sessions.assistants.models`       | All assistants features and model listing on the selected daemon                                      |
| `agent-gateway.v1.sessions.assistants`              | Steering, built-in Pi, instruction support in checks, chat instructions and Pi-only provider settings |
| `agent-gateway.v1.sessions.steering`                | Live execution with steering readiness, scoped input and sequenced outcomes                           |
| `agent-gateway.v1.sessions`                         | Runtime management and live execution                                                                 |
| `agent-gateway.v1.runtimes`                         | Runtime management when either peer lacks sessions                                                    |
| `agent-gateway.v1`                                  | Registration and heartbeats, including peers with only the retired agents extension                   |

The daemon installs its dispatcher synchronously on the registration reply.
An older gateway, an older daemon or a proxy filtering the first offer limits
both peers to their shared features. All six session variants can run
external turns without Gateway instructions. The four assistants variants
carry instruction snapshots and provider settings. Filtering MCP retains Debug.
Filtering both Debug-capable protocols retains model listing. Filtering all model listing
offers leaves Pi turns available with saved or manually entered IDs. Earlier variants keep
their strict frames and report only editable runtimes. Their lists cannot
establish that a built-in binding has disappeared.

On the original sessions variant, Telegram corrections queue. All five steering
variants also need live ACP v1 support to inject a correction. The daemon checks the adapter name and version against the [Codex steering contract](https://github.com/agentclientprotocol/codex-acp/blob/main/docs/steering.md) in `@agentclientprotocol/codex-acp` 2.18.0 and the [Claude example](https://github.com/agentclientprotocol/claude-agent-acp/blob/main/examples/steering.ts) in `@agentclientprotocol/claude-agent-acp` 0.120.1. Explicit advertisement of the same idle behavior also qualifies.

Each steering input reserves a FIFO position and targets one owner, turn and session. The daemon serializes corrections with terminal accounting. An injected result splits assistant output at the new attributed user message. A definite refusal or unused input restores the queue position. Ambiguity pauses dispatch. Recovery replays sequenced events without resending corrections.

For sessions, the gateway sends `sessions.hello` with the credential generation
and the daemon returns `sessions.instance` with its process ID (a random UUID).
Only the current socket can deliver execution events. Short session requests
use a separate ID space from runtime calls. Neither waits for a prompt result
or holds up heartbeats.

Each turn belongs to a daemon ID, credential generation, process instance,
conversation, environment revision and turn ID. The gateway commits readiness
before authorizing that exact session to prompt. A progress acknowledgement
alone never authorizes a prompt. Permission claims are single-use, even when
the reply is lost. No decision or runtime management RPC is replayed.

A management viewer opens `GET /api/v1/conversations/{conversationId}/debug`.
On the Debug and MCP variants, Gateway shares a leased `debug.subscribe` for the
original binding and waits for `debug.ready`. Each viewer starts at its own
boundary. Gateway samples agent and chat instructions separately from dispatch.
The daemon observes ACP before transcript batching. Bundled Pi uses a private
pipe on descriptor 4 for projected HTTP requests and streaming responses.
External programs expose ACP only.

Bounded `debug.event` fragments carry the subscription and turn identity.
Loss produces a gap or ends observation. The last viewer leaving sends
`debug.unsubscribe`. Diagnostics never enter committed progress, acknowledgements,
storage or reconciliation. Reconnecting starts a fresh observation.

The daemon retains up to 4 MiB of unacknowledged progress per turn. On
reconnection within 60 seconds the same owner reconciles from the last
contiguous committed sequence, including results produced while the gateway
was down. The gateway requests missing events on gaps. Expiry, overflow or
ownership changes end recovery. A new process cannot take over an active turn.

| Failure                                                      | Expected behavior                                                                                                                                                                                           |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WSS disconnects during a turn                                | The daemon buffers events and keeps the turn alive within the recovery limits. Setup waits for authorization. No new permission is granted offline.                                                         |
| The ACP process exits                                        | The gateway retains the conversation. The daemon can restore session context only when the ACP program supports [session loading or resumption](https://agentclientprotocol.com/protocol/v1/session-setup). |
| A turn or tool call may have executed but its result is lost | Report an unknown outcome. Do not automatically repeat an operation that may have had side effects.                                                                                                         |
