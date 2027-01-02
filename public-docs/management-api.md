# Manage the gateway over HTTP

Open the [dashboard](http://127.0.0.1:8080/) on the gateway host or use the
same API from a script. Choose **API reference** at the bottom of the sidebar
or the book icon on the collapsed rail. On a phone, open **Toggle sidebar**
first. The [interactive reference](http://127.0.0.1:8080/docs) opens in
a separate tab and leaves the dashboard on the current page. Expand the
list operation, choose **Try it out**, then **Execute**.

**There is no management login.** Anyone who can reach the listener can
read transcripts and workspace paths, change agents, issue enrollment commands,
permanently delete daemons and run software as connected daemon accounts.
Protect the gateway database and its backups. Keep the listener on loopback
or behind an authenticating proxy. HTTP carries commands and settings in cleartext.
Keep the public WSS proxy separate.

If you use a reverse proxy, authenticate every path including the API,
events and reference. Terminate TLS and validate the public Host and browser
Origin against your allowed external origin before forwarding. For a gateway
on its default loopback listener, set the upstream Host to `127.0.0.1:8080`
and rewrite a validated browser Origin to `http://127.0.0.1:8080`. Keep
Origin absent for direct clients that omit it. Forwarded headers do not
override gateway checks. Disable request body logging and allow time for
runtime operations and long-lived events.

## Reach the gateway

For [worktree development](daemon-setup.md#use-the-local-daemon-build),
use the dashboard address printed at startup. Open `/docs` at that address
or append `/api/v1` to its origin for the API. Substitute the current port
in the examples below. It can change on restart.

For a [regular gateway](daemon-setup.md#start-the-gateway), management defaults to
`127.0.0.1` on port `8080`. Use `--management-host` and `--management-port`
to change these independently of the daemon listener. If the port is taken,
startup fails. The `--url` value still supplies the WSS address for hosts.

For remote access, leave management on loopback. Replace the SSH destination
and run this on your computer. Keep the tunnel open while using the links above.

```sh
ssh -N -L 127.0.0.1:8080:127.0.0.1:8080 operator@gateway.example.com
```

For Docker, follow the [container prerequisites](daemon-setup.md#start-a-gateway-container).
Publish management only on host loopback. The gateway warns because it listens
on every interface inside the container. Only share its container network with
trusted workloads. Replace the version and WSS URL for your installation.

```sh
docker run -d --name gateway -p 127.0.0.1:8443:8443 -p 127.0.0.1:8080:8080 \
  -v "$PWD/tls:/tls:ro" -v gateway-data:/home/node/.agent-gateway-server \
  'skwinnik/gateway:0.1.0' serve --host 0.0.0.0 --management-host 0.0.0.0 \
  --url 'wss://gateway.example.com/daemon/ws' --cert /tls/cert.pem --key /tls/key.pem
```

## Create and inspect a daemon

These examples use curl and jq. Set the base URL in one shell and fetch the
OpenAPI document. Direct clients need no cookies or Origin header. Browser
requests must use the management origin.

```sh
api=http://127.0.0.1:8080/api/v1
curl -fsS "$api/openapi.json" | jq '.paths | keys'
```

The worktree server accepts only `run`. It returns HTTP 400 for `setup`
without creating a record. A manual request creates an independent daemon.
[Copy or replace its command](daemon-setup.md#test-manual-enrollment)
from the issuing worktree. The default daemon enrolls automatically.

Regular gateways accept `run` for foreground use or `setup` for a service.
Send a nonblank
name of up to 128 characters without control characters. Keep the JSON
body within 4096 bytes.

The HTTP 201 response contains the only copy of the command. Use a private
terminal, keep the output out of logs and [run the command on the host](daemon-setup.md#run-in-a-terminal)
before the UTC time in `expiresAt`. The token works once and expires after
15 minutes.

For a [local development certificate](daemon-setup.md#use-a-development-certificate-on-this-computer),
keep the full command, including any certificate setting for the daemon.
When the gateway runs with `--dev`, the command uses the
[local daemon build](daemon-setup.md#test-service-installation-with-a-built-gateway) on the gateway host.

```sh
created=$(curl -fsS -H 'Content-Type: application/json' \
  -d '{"name":"Build Mac","mode":"run"}' "$api/daemons")
id=$(printf '%s' "$created" | jq -r .daemonId)
printf '%s' "$created" | jq -r '.expiresAt, .command'
unset created
```

List all records and check the same ID. A new daemon stays `pending` until
its first registration. An `online` record includes the current OS and
version. These fields return to null when the host goes `offline`.

```sh
curl -fsS "$api/daemons" | jq .
curl -fsS "$api/daemons/$id" | jq .
```

If creation times out, list records before trying again. A second request
creates a second ID. For a lost or expired command,
[issue a replacement for the existing ID](daemon-setup.md#check-or-restore-access)
through the private CLI. For a worktree, follow the [local recovery instructions](daemon-setup.md#recover-a-worktree-connection). Reads never return the original command.

## Delete a daemon by ID

**Deletion is permanent.** The gateway disconnects the host and invalidates
its key and any unused setup token. Its agents become unavailable immediately
and their previous chats become permanently read-only. The service and saved configuration
remain on the host. To keep the ID for recovery, use
[revocation](daemon-setup.md#check-or-restore-access).

Use the `api` and `id` variables from the creation example. Check the full
ID and name first. Names can repeat.

```sh
curl -fsS "$api/daemons/$id" | jq '{daemonId, name, state}'
```

Send this request only when you are ready to remove that record. The API
acts immediately without a confirmation prompt.

```sh
curl -fsS -X DELETE -o /dev/null -w '%{http_code}\n' "$api/daemons/$id"
```

Success returns HTTP 204 with an empty body. The command prints the status.

```text
204
```

A lookup or another deletion of that ID returns HTTP 404 with
`daemon_not_found`. If the response was lost, check the ID again.
See [how to reuse the host](daemon-setup.md#delete-a-daemon-from-the-gateway)
to enroll it under a new ID.

## Watch connections

Use Server-Sent Events (SSE) to watch registration, disconnection and
deletion without polling. A deleted ID disappears from the next snapshot,
even if the daemon was pending or offline. Run this in the same shell and
press Ctrl+C to disconnect.

```sh
curl -fsSN "$api/events"
```

Each connection starts with a `daemons` event. On an empty gateway it looks
like this.

```text
event: daemons
data: {"daemons":[]}
```

Replace the entire list with the JSON in each event. Match records by
`daemonId` because names can repeat. Ignore comment lines beginning with
a colon. During a stream outage, treat the last view as stale. Reconnect
with the same request after an interruption or gateway restart. The first
snapshot includes changes you missed, with no cursor or replay required.

## Manage runtimes on one connected host

If you used the earlier canary, replace the daemon paths `/agents`,
`/agent-candidates` and `/agent-registry` with `/runtimes`,
`/runtime-candidates` and `/runtime-registry`. Use `runtimeId` for the
saved ID and `runtimes` for the collection. Handle `runtime_not_found`
in place of `agent_not_found`. The old routes have no aliases.
[Transfer the saved settings](runtimes.md#transfer-settings-from-a-canary-build)
and read a fresh revision before writing.

Use the daemon ID from the earlier example. Read the current revision, scan local programs and browse the stable Registry. These requests leave programs stopped.

```sh
host="$api/daemons/$id"
runtimes=$(curl -fsS "$host/runtimes")
revision=$(printf '%s' "$runtimes" | jq -r .revision)
printf '%s' "$runtimes" | jq .runtimes
curl -fsS "$host/runtime-candidates" | jq .
curl -fsS "$host/runtime-registry" | jq '.choices[] | {registryId, version, distribution, reference, reason}'
```

With the assistants protocol, a new host returns one entry with
`runtimeId` set to `builtin:pi` and `builtin` set to true. Runtime lists omit workspace paths. The revision covers editable entries only. Older
connections list just those entries. Their lists leave bindings to **Built-in** intact.

Check **Built-in** without a provider. Encode the colon once in the URL. The literal
colon also works. A successful response returns HTTP 200 and the literal
JSON ID `builtin:pi`.

```sh
curl -fsS -X POST "$host/runtimes/builtin%3Api/check" | jq '{runtimeId, revision, modes: .check.instructionModes}'
```

Adding, replacing or deleting **Built-in** returns HTTP 409 with `runtime_read_only`.
Malformed escapes, double encoding and embedded path separators return
HTTP 400 with `invalid_request`. The editable ID `pi` follows the usual
external runtime rules.

A current successful check reports `instructionModes` on `check` and
`lastCheck`. **Built-in** reports `append` and `replace`. External programs may
support only `append` or return an empty array for first-message context
delivery. A missing field means support is unknown.

Each runtime can include `lastCheck` with a `status` of `passed` or `failed`. A failure includes a safe error `code`. An absent `lastCheck` means the daemon has no recorded result for that runtime and its current settings. Checking a saved runtime leaves the configuration revision unchanged.

For a detected selection, copy its ID and fingerprint and set the kind to `detected`. For a Registry selection, copy the registryId, version, distribution and fingerprint and set the kind to `registry`. Review the source and any missing digest first. A reason indicates an unavailable distribution. The [interactive reference](http://127.0.0.1:8080/docs) shows each request shape.

The following requests execute software on the selected host. Substitute the absolute path of a trusted ACP program on that host. Use an unused ID. Keep JSON bodies within 32 KiB. Arguments and environment values stay out of responses. Avoid putting secrets in shell history.

```sh
program=/opt/tools/my-agent
body=$(jq -nc --arg cmd "$program" '{runtimeId:"demo",selection:{kind:"custom",command:$cmd}}')
saved=$(curl -fsS -H 'Content-Type: application/json' -d "$body" "$host/runtimes?revision=$revision")
printf '%s' "$saved" | jq .
revision=$(printf '%s' "$saved" | jq -r .revision)
curl -fsS -X POST "$host/runtimes/demo/check" | jq .
```

A successful check confirms ACP v1 initialization only. To change the runtime, send its complete replacement. Omitted settings are cleared.

```sh
body=$(jq -nc --arg cmd "$program" '{selection:{kind:"custom",command:$cmd,env:{AGENT_PROFILE:"work"}}}')
saved=$(curl -fsS -X PUT -H 'Content-Type: application/json' -d "$body" "$host/runtimes/demo?revision=$revision")
printf '%s' "$saved" | jq .
revision=$(printf '%s' "$saved" | jq -r .revision)
```

Removing the example runtime keeps installed software. Confirmed removal
immediately disables dependent agents and permanently locks their existing
chats. Review [recovery after removal](runtimes.md#recover-after-removal) first.

```sh
curl -fsS -X DELETE "$host/runtimes/demo?revision=$revision" | jq .
```

An HTTP 503 with `unsupported_daemon` means the runtime extension is unavailable.
[Check the versions and proxy settings](daemon-setup.md#start-the-gateway).
An HTTP 404 with `runtime_not_found` means the selected ID is missing on this
daemon. Refresh the list and check the host and runtime IDs.

On HTTP 409, inspect `error.code`. For `duplicate_id`, choose a different ID or explicitly replace the existing one. For `stale_revision`, read the runtimes again and review intervening edits. For `selection_changed`, repeat discovery before confirming. On `outcome_unknown` or a lost HTTP reply, refresh the list before taking further action. Never automatically repeat a launch or mutation. See [check results](runtimes.md#interpret-a-check) for recovery steps.

## Configure the built-in runtime and rotate a key

Use the connected daemon ID and API root from above. This example uses synthetic credentials for a [custom key and reverse proxy](providers.md). Replace the example base URL with an endpoint reachable from the daemon. For live use, supply the JSON on standard input from a protected source. Keep credentials out of shell history, arguments and logs.

```sh
provider=$(curl -fsS -H 'Content-Type: application/json' --data-binary @- "$api/providers" <<'JSON' | jq -r .providerId
{"name":"Studio","baseUrl":"https://example.org/v1","auth":{"mode":"custom","name":"X-Model-Key","prefix":"Token "},"headers":[{"name":"Authorization","value":"Bearer proxy-sentinel"}]}
JSON
)
keys="$api/providers/$provider/keys"
key=$(printf '%s' '{"name":"Work","secret":"key-sentinel"}' | curl -fsS -H 'Content-Type: application/json' --data-binary @- "$keys" | jq -r .keyId)
```

Choose a daemon you trust. Listing sends the selected key and any additional headers to that daemon before you create an agent. The daemon requests the provider’s model list without starting the runtime or sending a prompt.

```sh
jq -nc --arg host "$id" --arg key "$key" '{daemonId:$host,keyId:$key}' |
  curl -fsS -H 'Content-Type: application/json' --data-binary @- "$api/providers/$provider/models" | jq .
```

For a provider configured with **No key**, set `no_key_provider` to its provider ID and send a null key ID.

```sh
jq -nc --arg host "$id" '{daemonId:$host,keyId:null}' |
  curl -fsS -H 'Content-Type: application/json' --data-binary @- "$api/providers/$no_key_provider/models" | jq .
```

A successful response contains the distinct IDs in provider order. For example, a provider might return the following list.

```json
{ "models": ["team/chat", "team/fast"] }
```

An empty array means the provider returned no usable IDs. For HTTP 502, check the selected key and headers for `provider_auth_failed`, or the base URL and support for `GET /models` for `provider_models_unavailable`. For HTTP 503, check [daemon connectivity and versions](daemon-setup.md#start-the-gateway). For HTTP 504, retry after checking the endpoint from the daemon host.

Set `model` to a Chat Completions ID for the first provider. You can also use a known ID if listing fails or omits it. Creating the agent and rotating the key are independent of listing.

```sh
model='team/chat'
jq -nc --arg host "$id" --arg provider "$provider" --arg key "$key" --arg model "$model" \
  '{name:"Assistant",daemonId:$host,runtimeId:"builtin:pi",modelSelection:{providerId:$provider,keyId:$key,model:$model},instructions:{text:"Answer briefly.",mode:"append"}}' |
  curl -fsS -H 'Content-Type: application/json' --data-binary @- "$api/agents" | jq .
printf '%s' '{"secret":"rotated-sentinel"}' | curl -fsS -X PATCH -H 'Content-Type: application/json' --data-binary @- "$keys/$key" | jq .
curl -fsS "$api/providers/$provider" | jq .
curl -fsS "$keys" | jq .
```

Provider and key creation each return 201. Agent and provider writes accept JSON bodies up to 128 KiB. Rotation returns 200 with the same key ID. Reads return names, IDs and presence flags for credentials. Deleting the assigned key or provider returns 409 with `provider_in_use`. Reassign the agent first. DELETE on an unused record returns 204.

Other auth modes are `bearer`, `api-key` and `none`. For these modes send only `mode` in `auth`. Use a null `keyId` for `none`. Omit `headers` on PATCH to retain the list. To replace it, send the whole list and omit `value` on unchanged names. Changing `baseUrl` requires all retained header values and a `replacements` array with one `keyId` and new `secret` per key. A 503 with `provider_key_unavailable` calls for [restoring the matching backup](providers.md#protect-and-restore-credentials).

The example omits `workspace`, so the response contains `"workspace": "scratch"`. Only **Built-in** requires and accepts `modelSelection`. PATCH that selection alone to switch models or keys on the next turn. Any runtime accepts multiline instructions of up to 16,384 characters with mode `append` or `replace`. PATCH with null `instructions` to clear them for new chats. Existing chats keep their original instructions.

## Configure an agent

For any runtime, set `workspace` to `scratch` (**None**) or an absolute POSIX path (**Host path**). POST defaults to `scratch`. Gateway stores the same value in each new chat. The daemon checks the directory when a turn starts. See [workspace access and file lifetime](runtimes.md#choose-a-workspace).

An older daemon can run external programs with a host path and no Gateway instructions. A turn that requires `scratch`, **Built-in** or instructions returns `unsupported_daemon` before Gateway saves the message. Upgrade the daemon and retry.

Use the `api` variable above and the `id` of a connected daemon with
a [configured runtime](runtimes.md) named `work`. Adjust the runtime ID and
absolute workspace path to match your host. The gateway lists runtimes without
launching a program or checking the directory. A successful creation returns
HTTP 201 and a new `agentId`. Inspect the record and change only its name.

```sh
binding=$(jq -nc --arg host "$id" '{daemonId:$host,runtimeId:"work",workspace:"/srv/app"}')
body=$(printf '%s' "$binding" | jq -c '. + {name:"Developer"}')
agent=$(curl -fsS -H 'Content-Type: application/json' -d "$body" "$api/agents" | jq -r .agentId)
curl -fsS "$api/agents/$agent" | jq .
curl -fsS -X PATCH -H 'Content-Type: application/json' -d '{"name":"Reviewer"}' "$api/agents/$agent" | jq .
```

A rename works offline. Changing the environment permanently closes all
previously writable chats, including archived ones. Check `writableChatCount`
before saving. To move or repair the agent, send all three environment
fields together, including `workspace`. For **Built-in**, include the full `modelSelection` too. For example, after recreating the same runtime, explicitly
save the original binding to enable new chats.

```sh
curl -fsS -X PATCH -H 'Content-Type: application/json' -d "$binding" "$api/agents/$agent" | jq .
```

If you receive HTTP 409 with `agent_changed`, read the agent again and review
its current settings before editing. Deleting the agent by ID with
`DELETE` returns HTTP 204 and permanently closes its chats to messages.
The gateway retains the agent's last name and all history.

## Connect an MCP server

Use the `api` and `agent` variables above. Review [destination trust, shared credentials
and key backups](mcp.md#protect-the-connection) first. Replace the sample URL with
your trusted Streamable HTTP endpoint. This example uses a server without credentials.

```sh
servers="$api/integrations/mcp/servers"
saved=$(curl -fsS --json '{"name":"Tasks","url":"https://example.test/mcp","auth":"none"}' "$servers")
server=$(printf '%s' "$saved" | jq -r .serverId)
checked=$(printf '%s' "$saved" | jq '{revision}' | curl -fsS --json @- "$servers/$server/check")
published=$(printf '%s' "$checked" | jq '{revision}' | curl -fsS --json @- "$servers/$server/refresh")
curl -fsS "$servers/$server/tools" | jq '{freshness,catalogRevision,tools}'
```

Check updates `lastCheck`. Refresh also publishes the catalog. Review the tools
before granting access. For a tool named `read`, require approval on every call
and leave the others disabled.

```sh
connections="$api/agents/$agent/mcp/connections"
printf '%s' "$published" | jq '{serverId,serverRevision:.revision,catalogRevision,access:[{name:"read",level:"ask"}]}' |
  curl -fsS --json @- "$connections" | jq .
curl -fsS "$connections/$server" | jq .
```

PATCH the connection with its current `revision`, `serverRevision`, `catalogRevision`
and complete `access` list. An empty list disables every tool. DELETE either
resource with its own current `revision` query parameter. After `mcp_conflict`
reload and review the current record, including affected agents, before retrying.

For authenticated endpoints use `auth` set to `bearer` with `token`, or `custom`
with a `headers` array of name and value pairs. Keep secrets out of the command
line and logs. A server read returns `hasToken` and header names with `hasValue`.
PATCH the server with its current revision and omit unchanged secrets at the same URL.
Supplying a header list replaces it. Back up the matching private `mcp.key` after
adding the first credential.

## Start and inspect a Web chat

Supply only the agent ID. Each request creates an independent conversation.
If creation returns HTTP 409 with `agent_unavailable`, repair the binding first.
Creating or reading the thread runs no program. Keep secrets out of messages.
Both send endpoints accept nonblank text up to 16,384 characters within 65,536 bytes of JSON.

```sh
body=$(jq -nc --arg agent "$agent" '{agentId:$agent}')
chat=$(curl -fsS -H 'Content-Type: application/json' -d "$body" "$api/conversations" | jq -r .conversationId)
thread="$api/conversations/$chat"
curl -fsS "$thread" | jq '{snapshot, source, canSend, readOnlyReason, messages}'
```

### Watch live runtime traffic

**Anyone with management access can see sensitive content**, including instructions,
messages, tool descriptions and earlier messages sent to Pi again. Keep the
terminal private. Disable response logging, caching and buffering for this
stream at every proxy. Use the management listener for Web chats and active
Telegram conversations.

Send a GET request to `/api/v1/conversations/{conversationId}/debug` without
a body or query parameters. Use the thread URL above. Press Ctrl+C to detach.

```sh
curl -fsSN "$thread/debug"
```

HTTP 200 opens a `text/event-stream` response with `Cache-Control: no-store`
and `X-Accel-Buffering: no`. Wait for the second status below before sending a
message if you want to observe setup. Subscribing starts no work. Disconnecting
leaves the turn running.

```text
event: status
data: {"conversationId":"c50f7b19-b426-48d3-83a2-808a31fc9987","sequence":1,"type":"status","status":"connecting"}

event: status
data: {"conversationId":"c50f7b19-b426-48d3-83a2-808a31fc9987","sequence":2,"type":"status","status":"live"}
```

- A `context` event samples current agent instructions and the original chat
  settings on attachment and dispatch. A late attachment can identify the
  active turn. Earlier exchanges remain unavailable.
- An `exchange` event describes observed Gateway, ACP or built-in Pi traffic.
  Group by `turnId`. Match a request to its response using the process, initiator
  and RPC ID. Pi numbers assistant and compaction calls within the prompt.
  A request alone does not confirm acceptance. Check for omitted fields.
- A `gap`, missing sequence number or disconnect means evidence may be
  incomplete. Slow readers can lose events or be disconnected. Reconnect
  with the same GET for future activity. Sequence numbers restart at one.
  There is no replay, even with `Last-Event-ID`. Do not repeat the turn.

An `unavailable` status ends the stream. Choose a current conversation for
`binding_closed`, restore the host for `daemon_unavailable`, update both peers
for `unsupported_daemon` or retry later for `busy`. An invalid ID, body or
query returns HTTP 400 (`invalid_request`). A disallowed Host or Origin returns
403 (`forbidden`). An unknown ID returns 404 (`conversation_not_found`).

### Run a live turn

**A live send can incur provider charges.** Check the original workspace and runtime. **Built-in** has no native host file tools. It can use enabled [MCP tools](mcp.md) and uses [Providers](providers.md). External programs can change files and use [provider access on the host](runtimes.md#prepare-a-runtime-for-live-chats).
Anyone with management access can read the thread, authorize tools or stop work.

In another terminal with the same thread URL, follow committed changes.
Each connection starts with a `snapshot`. Apply each `turn` event by replacing
your copy of the conversation and turns. Check the conversation ID, ignore
duplicate cursors and reconnect on a gap. Closing the stream leaves work running.

```sh
curl -fsSN "$thread/events"
```

To identify MCP calls, add `include=mcp` to the subscription each time you
connect. Repeated, unknown or invalid parameters return HTTP 400
(`invalid_request`).

```sh
curl -fsSN "$thread/events?include=mcp"
```

In both `snapshot` and `turn` events, look for `mcp` on each entry in
`turns[].tools`. It pairs the server name (`server`) with the exact remote
tool name (`remoteTool`) recorded when the call began. Match updates by
`toolCallId` within the turn, even when two calls use the same tool.
Calls without recorded names omit `mcp`, as do the default stream and
ordinary turn responses. Activity contains no MCP arguments or results.
For a pending review, see [Answer a pending choice or stop](#answer-a-pending-choice-or-stop).

Create one UUIDv4 per intended message. Save it before sending.

```sh
request=$(uuidgen | tr '[:upper:]' '[:lower:]')
body=$(jq -nc --arg id "$request" '{requestId:$id,text:"Review the build"}')
turn=$(curl -fsS -H 'Content-Type: application/json' -d "$body" "$thread/turns" | jq -r .turnId)
job="$thread/turns/$turn"
curl -fsS "$job" | jq .
```

HTTP 202 means the gateway saved the message. An identical request returns
the current turn with HTTP 200. Changed text under that ID gives HTTP 409
`request_conflict`. Wait for the active turn on `turn_in_progress`. If a response
is lost, **look up the request before doing anything else**. Never automatically
resubmit. Read the thread to resolve ordered message IDs.

```sh
curl -fsS "$thread/turns" | jq --arg id "$request" '{availability, match: [.turns[] | select(.requestId == $id)]}'
curl -fsS "$thread" | jq .messages
```

For HTTP 503, reconnect an offline host or upgrade an unsupported daemon.
A failed turn reports a safe failure code. A stopped turn records the ACP
stop reason. For `outcome_unknown`, inspect the workspace and provider
before proceeding. The operation may have run even if no reply arrived.

### Queue a follow-up

To send a follow-up when the current turn completes, post a new request ID
and text to the conversation's queue. The gateway saves the message and
returns HTTP 204. It starts the first waiting message after a normal reply,
including when the reply finished just before the request arrived.

```sh
next=$(uuidgen | tr '[:upper:]' '[:lower:]')
followup=$(jq -nc --arg id "$next" '{requestId:$id,text:"Check the tests next"}')
curl -fsS -H 'Content-Type: application/json' -d "$followup" "$thread/queue"
curl -fsS "$thread/turns" | jq '.queue // []'
```

The turn list and conversation events include `queue` when messages are
waiting. Each item retains its `requestId` when it starts. To remove an item,
send DELETE to `/api/v1/conversations/{conversationId}/queue/{requestId}`.
Removing an item that already started leaves its turn running.

After cancellation, failure, a limit or an uncertain result, check the
workspace before continuing. To resume, send POST with an empty body to
`/api/v1/conversations/{conversationId}/queue/{requestId}/resume` using
the first waiting ID. A changed head or an active turn returns HTTP 409.

### Answer a pending choice or stop

For a permission with `origin` set to `mcp`, review `server`, `remoteTool`
and `arguments` in the pending turn. These are visible to management users
and authorized private Telegram reviewers. Choose `allow_once` or `reject_once`
only for that call. Check the service before retrying an uncertain outcome.

A runtime can request independent approval. Inspect each runtime permission's command, paths, expiry in Unix milliseconds
and options. Choose one offered ID deliberately. Replace both example
IDs with values from the same pending request. Never select by position.

```sh
curl -fsS "$job" | jq .permissions
permission='replace-with-permission-uuid'
option='replace-with-offered-option-id'
decision=$(jq -nc --arg id "$option" '{optionId:$id}')
curl -fsS -H 'Content-Type: application/json' -d "$decision" "$job/permissions/$permission" | jq .state
```

HTTP 202 accepts the decision without guaranteeing tool success. A stale
choice returns HTTP 409. Never repeat an approval after a lost reply.

For `awaiting_context`, match `userMessageId` to the pending message. “Start a fresh session with the pending message? The chat’s original instructions still apply if set. Earlier messages won’t be sent.” Confirm once within five minutes. Earlier history stays visible in the same chat. Successful recovery needs no confirmation. Create a new conversation to use current agent instructions.

```sh
curl -fsS -H 'Content-Type: application/json' -d '{"freshContext":true}' "$job/continue" | jq .state
```

To decline or stop an outstanding turn, send an empty POST. Check the actual
result afterward. Stop cannot undo earlier file changes.

```sh
curl -fsS -X POST "$job/cancel" | jq .state
curl -fsS "$job" | jq '{state, stopReason, failure, promptAuthorized}'
```

### Save a simulated pair

The legacy messages endpoint saves both messages locally. It never starts
a live turn or forwards this pair to the provider.

```sh
curl -fsS -H 'Content-Type: application/json' -d '{"text":"Review the build"}' "$thread/messages" | jq .messages
```

The HTTP 201 pair has `simulated` set to false for the user and true for
the assistant. If a reply is lost, read the thread before deciding whether
to send again. Never automatically repeat a send. HTTP 409 with
`conversation_read_only` means you need a new chat. With `source_read_only`,
the source allows inspection only through this API.

### Organize history

Rename and archive the chat, find it by title and agent, then restore it.
Use `status=read-only` for permanently locked history. Archiving changes
neither access nor activity order. Omit `archived` to list unarchived chats.

```sh
curl -fsS -X PATCH -H 'Content-Type: application/json' -d '{"title":"Build review","archived":true}' "$thread" | jq .archivedAt
curl -fsS "$api/conversations?agentId=$agent&archived=true&status=active&q=build" | jq .conversations
curl -fsS -X PATCH -H 'Content-Type: application/json' -d '{"archived":false}' "$thread" | jq .archivedAt
```

## Manage Telegram bots

Register each bot once. Connect it separately to each agent that needs it. The former bot-relative paths `/connections`, `/discoveries` and `/discoveries/{discoveryId}` now return 404. Remove default and nested agent IDs from your requests.

### Register a bot

POST to `/api/v1/gateways/telegram/bots` with a token to register an idle bot (201). Replace the placeholder locally. Tokens are write-only. See [Telegram setup](telegram.md) for key recovery.

```json
{ "token": "REDACTED" }
```

GET the collection for `bots` or append `/{botId}` for the verified identity, polling status, revision and `connectedAgentIds`. The bot reports `idle`, `connecting`, `polling` or `error`. Read `enabled` on each agent connection. Every successful account PATCH or connection write advances the same bot revision once. Always use the current value.

### Create another bot through a manager

The manager can obtain and revoke tokens for the bots it manages. Protect its token and keep the management listener private. Registration alone leaves Bot Management Mode off.

PATCH `/api/v1/gateways/telegram/bots/{botId}/management-mode` with the first bot's ID and current revision.

```json
{ "revision": 1, "managerMode": true }
```

GET `/api/v1/gateways/telegram/bot-management` and find the manager in `accounts`. Wait for management `status` to reach `ready`. Ordinary polling can remain `idle`. For `error`, check `diagnostic`, correct the problem and repeat the PATCH at the current revision. A verified change advances the revision once.

POST to `/api/v1/gateways/telegram/bots/{botId}/managed-bot-requests` with the manager's new revision. Choose a name of 1–64 characters and a username of 5–32 ASCII letters, digits or underscores ending in `bot`.

```json
{ "revision": 2, "name": "Developer", "username": "Example_DevBot" }
```

Save the returned `requestId` and show `creationUrl` to the intended creator. They have five minutes to open the form and confirm in Telegram while you review and register the bot. If they change the username beyond capitalization, the request won't match. Use token registration for the resulting bot. Neither cancellation nor expiry deletes a bot in Telegram.

Any management client can find live `requestIds` in the summary and GET `/api/v1/gateways/telegram/bots/{botId}/managed-bot-requests/{requestId}`. The creation URL appears only in the initial response. Wait for `waiting` to become `matched`. Compare the candidate's actual name, username, numeric bot ID and creator's name and numeric ID with the intended identities. DELETE the same URL to cancel a waiting or matched request (204). Start again after cancellation, expiry or invalidation. Editing the manager invalidates live requests.

If both IDs match, POST the reviewed decimal strings and original manager revision to `/api/v1/gateways/telegram/bots/{botId}/managed-bot-requests/{requestId}/confirm`.

```json
{ "revision": 2, "telegramBotId": "12345", "creatorUserId": "98765" }
```

The response (201) contains an idle bot at revision 1. If the response is lost, read the request again and use `registeredBotId` when the state is `confirmed`. Use that local UUID as `botId` for the separate connection steps below. The creator gets no permissions. The gateway leaves Telegram user restrictions unchanged.

### Save a reusable Telegram identity

Use the shared directory to save a user before creating an agent. The directory starts empty, including on gateways with existing rules. It never imports IDs from rules or chats.

POST to `/api/v1/gateways/telegram/directory/bots/{botId}/discoveries` with the bot's revision. The response (201) contains a five-minute command. Show it only to the intended user and ask them to send it to the bot in private.

```json
{ "kind": "user", "revision": 1 }
```

For a group or topic, use `group` or `topic` and send the returned bot-addressed command in that location. For a topic you can include a negative `chatId` string to restrict detection to one group.

GET `/api/v1/gateways/telegram/directory/bots/{botId}/discoveries/{discoveryId}`. Check the first matched candidate's name and IDs. DELETE the same URL to cancel a wrong match (204). If the match is correct, POST the original revision to `/api/v1/gateways/telegram/directory/bots/{botId}/discoveries/{discoveryId}/confirm`.

```json
{ "revision": 1 }
```

Confirmation returns the saved entry (200) and leaves the bot revision and permissions unchanged. GET `/api/v1/gateways/telegram/directory` to list `users` and `groups` with nested `topics`. You can reuse these IDs on any bot. A topic includes its parent group. The same topic number in another group identifies a different topic.

### Connect an agent and choose a saved user

POST to `/api/v1/agents/{agentId}/telegram/connections` for an available agent. Replace the sample bot ID with the saved ID.

```json
{ "botId": "247947ea-e7fd-49ab-a463-f2026236fc19", "revision": 1 }
```

The response (201) contains the pair's IDs, revision, disabled state and empty settings. GET the same collection for `connections`. Append `/{botId}` to read or PATCH one connection (200). PATCH takes a revision and either `enabled`, complete `settings` or both. Omitted fields keep their saved values.

If the directory returned user ID 12, PATCH `/api/v1/agents/{agentId}/telegram/connections/{botId}` with the following settings for a new connection. On an existing connection, preserve other settings. The connection stays disabled until you enable it separately.

```json
{
  "revision": 2,
  "settings": {
    "busy": "steer",
    "steering": { "who": "author", "triggers": ["mention", "original"] },
    "whoCanApprove": { "kind": "everyone" },
    "private": { "enabled": true, "users": ["12"] },
    "groups": []
  }
}
```

### Detect directly for one connection

This alternative starts from an empty connection at revision 2. Use it only to change a specific connection. It does not save a directory entry. The two kinds of discovery ID cannot be exchanged.

POST to `/api/v1/agents/{agentId}/telegram/connections/{botId}/discoveries` for a single-use command (201). Choose `user`, `group` or `topic`.

```json
{ "kind": "user", "revision": 2 }
```

Show the command once. Append `/{discoveryId}` to that URL and GET the candidate or DELETE to cancel. Check both endpoints and the observed identity. To confirm user 12, PATCH the same connection at the original revision with the returned discovery ID. This example starts from empty settings. Private chats stay disabled.

```json
{
  "revision": 2,
  "discoveryId": "9b01577e-e8d9-4eba-ad9c-9c5572300918",
  "settings": {
    "busy": "steer",
    "steering": { "who": "author", "triggers": ["mention", "original"] },
    "whoCanApprove": { "kind": "everyone" },
    "private": { "enabled": false, "users": ["12"] },
    "groups": []
  }
}
```

Limit confirmation to the observed change. For a new topic in an unlisted group, select only that topic. Restart detection on `telegram_discovery_invalid`. To prepare access for this user, PATCH the connection at revision 3 with the complete settings and set `private.enabled` to true. Leave the connection disabled until you review the audience.

### Check and enable

POST without a body to either check endpoint.

- `/api/v1/gateways/telegram/bots/{botId}/check` reports identity, polling and private topics.
- `/api/v1/agents/{agentId}/telegram/connections/{botId}/check` adds this agent's group delivery, reviewer, reaction and steering results.

Compare the returned revision with the saved bot. Each result includes a check ID, scope, explanation and status of `ready`, `warning`, `blocked` or `unknown`.

GET `/api/v1/gateways/telegram/bots/{botId}/assignments` and review each owner, audience and exception, including disabled reservations. Enable the connection by sending this PATCH to `/api/v1/agents/{agentId}/telegram/connections/{botId}` at the reviewed revision. The direct detection example reaches revision 4. Use revision 3 after the directory example.

```json
{ "revision": 4, "enabled": true }
```

The first enabled connection starts polling. When you disable or remove the last enabled connection, the bot returns to `idle`. Detection can still receive a setup code without granting access.

Disabling preserves reservations. Removing a topic exception can expose it to **All topics**. Review the assignments before sending DELETE to `/api/v1/agents/{agentId}/telegram/connections/{botId}?revision={revision}` without a body (204). For a deleted agent you can still read, disable or delete the individual connection. Deleting the bot account removes its credentials and all connections.

### Replace a token on an unlinked account

Read `GET /api/v1/gateways/telegram/bot-management` and find the bot in `accounts`. When `managedBy` is null, you can replace its token even if the bot manages other accounts. A linked account rejects a token PATCH with HTTP 409 `telegram_bot_managed`, including when its manager is off.

PATCH `/api/v1/gateways/telegram/bots/{botId}` with the current revision and a token for the same Telegram account. Replace the placeholder locally. The gateway returns the updated account (200) and preserves connection settings and enabled states. The bot endpoint rejects `enabled` with HTTP 400.

```json
{ "revision": 5, "token": "REDACTED" }
```

### Rotate a managed token

Read both current revisions from the management summary. Follow the child's `managedBy.managerBotId` to its immediate manager. If the manager isn't `ready`, restore it first. If `userChanged` is true, review the reported ID and assignments before explicitly enabling each intended connection at its latest revision.

Rotation immediately cuts off other clients using the current token. After confirmation, POST to `/api/v1/gateways/telegram/bots/{botId}/rotate-token` using the child's local ID. This example follows the direct detection and enablement steps above.

```json
{ "revision": 5, "managerRevision": 2 }
```

HTTP 200 confirms the gateway stored a new verified token. The response contains the updated account without the token. HTTP 503 `telegram_rotation_uncertain` or a lost response means you cannot confirm revocation. Never retry automatically. Working connections or a changed revision cannot prove success.

Read the summary again. A repeated request with a stale revision returns HTTP 409 `telegram_bot_changed`. If you decide to revoke the **current** token, which may have just been issued, confirm a new rotation and POST again. Use these values only if the child has advanced to revision 6 and the manager remains at revision 2.

```json
{ "revision": 6, "managerRevision": 2 }
```

### Disable or remove a manager

To disable the manager, PATCH its management mode with its current revision.

```json
{ "revision": 2, "managerMode": false }
```

Disabling invalidates live requests and suspends manager actions while retaining links. DELETE `/api/v1/gateways/telegram/bots/{botId}` to remove one local account and its connections. Removing a manager unlinks the children. Their own valid tokens continue to work. Removing an account locally cannot delete a bot or withdraw Telegram-side authority.

### Move a topic in one edit

PATCH the receiving connection once. This separate example moves topic 8 in group -5 to an empty connection. Use the existing owner's ID for `fromAgentId` and preserve all other destination rules in `settings`. The gateway removes just the specified claim from the source.

```json
{
  "revision": 10,
  "settings": {
    "busy": "steer",
    "steering": { "who": "author", "triggers": ["mention", "original"] },
    "whoCanApprove": { "kind": "everyone" },
    "private": { "enabled": false, "users": [] },
    "groups": [
      {
        "chatId": "-5",
        "topicScope": "selected",
        "audience": { "kind": "selected", "users": ["12"] },
        "response": "addressed",
        "topics": [{ "topicId": "8" }]
      }
    ]
  },
  "moves": [
    {
      "kind": "topic",
      "fromAgentId": "ea447384-1458-43b1-8c8a-6642f5ab770c",
      "chatId": "-5",
      "topicId": "8"
    }
  ]
}
```

Use `private` with `userId` to move one private user or `all` with `chatId` to transfer the group default. Explicit topics stay with their owners.

On HTTP 409 with `telegram_assignment_conflict`, inspect `error.conflict` for the kind, location IDs, current `ownerId` and competing `agentId`. On `telegram_bot_changed`, reload the connection and assignments and review the new owners before resubmitting. A failed edit leaves all assignments intact.

## Inspect Telegram conversations

GET `/api/v1/conversations/{conversationId}/telegram` for the bot, chat, topic, original agent, route status, inputs, deliveries and decisions. Match each input's request ID to the queue or turn. Use the gateway message ID to locate it in history. A retired route keeps its original conversation ID. A Web or unknown conversation returns 404.

Refresh this read on conversation events and reconnect. Telegram conversations have `canSend` set to false. Sending messages, turns or queue entries through management returns 409. Operators can still stop active work, resolve decisions, remove waiting messages and resume an eligible queue on an active route.

### Resolve a shared decision

Use the same scoped permission, continue and cancel operations as for Web chats. Send exactly one offered option ID, including for persistent runtime grants and refusals. MCP choices always cover one call. Continue keeps the chat’s original instructions and sends only the pending message. Cancel declines the replacement. Expiry and Stop invalidate pending actions.

A 202 response records acceptance. A competing client can receive 409 `permission_conflict` or `turn_conflict`. Refresh the conversation and Telegram audit before acting again. The decision source is `telegram` with an actor ID or `management` for both dashboard and API. **Nobody** restricts only Telegram. A lost acknowledgement does not authorize another submission.
