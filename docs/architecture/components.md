# Project layout and configuration

[Architecture overview](../architecture.md) · [Agent protocol](agent-protocol.md) · [Routing](routing.md) · [Channels](channels.md)

Agents connect to one gateway from local computers or a cluster. Each owns
its runtime, tools, credentials, and session storage. An agent's role does
not determine which driver it uses. Two installations of Pi can represent
two distinct agents with independent permissions and histories.

## Proposed workspace layout

The repository puts deployable entry points in `apps/*` and reusable code
in `packages/*`. This sketch shows where responsibilities would live as
integrations are added. It does not require creating every package up front.

```text
apps/
  gateway/             Register agents, accept tunnels and events, route deliveries, and serve the API
  gateway-admin/       Manage gateway configuration for all agents and channels in a web UI
  telegram/            Run the bot, handle topics and callbacks, and render deliveries
  agent-host/          Run a driver, serve AHP over an outbound tunnel, and post events

packages/
  gateway-core/        Registrations, session index, routing, and SQLite delivery jobs
  gateway-client/      Gateway API client for channels and the admin UI
  channel-protocol/    Shared job, lease, destination, and result types
  agent-connection/    Enrollment, credentials, outbound WSS, and authenticated HTTPS requests
  agent-events/        Shared event payloads and durable receipt types
  protocol-client/     Standard AHP client and state synchronization
  protocol-server/     Standard AHP server and runtime adaptation
  driver-codex/        Codex App Server integration
  driver-claude/       Claude Agent SDK integration
  driver-pi/           Pi RPC or SDK integration
  driver-acp/          Integration for ACP-compatible runtimes
```

The gateway core should have no dependency on a bot library or a particular
runtime SDK. A driver translates runtime-specific behavior into the
[agent contract](agent-protocol.md). A channel adapter translates the owner's
actions into the [Gateway API](channels.md). Adding a driver should leave
Telegram unchanged. Adding a channel should leave existing agents unchanged.

A native agent can implement [registration, tunneling, and event submission](agent-protocol.md)
directly. The Agent Client Protocol (ACP) driver connects compatible
runtimes to the host. Each host or native agent owns a persistent outbox.

The gateway stores events and jobs in its own SQLite database. Only the
gateway can read or write this file. Adapters [claim jobs](channels.md#channel-delivery)
over HTTPS using credentials scoped to their registered channel.
`apps/telegram` uses `gateway-client` and `channel-protocol`. It owns the bot
SDK, bot token, and a separate SQLite database on persistent storage.
The gateway and the adapter can deploy independently.

## Administration

`apps/gateway-admin` is the web interface for all settings the gateway owns.
It uses `gateway-client` to call [administrative operations](channels.md#administrative-access)
over HTTPS. It has no direct access to SQLite, agent tunnels,
or provider APIs. The gateway remains the source of truth.

| Area             | What the owner can do                                                                                       |
| ---------------- | ----------------------------------------------------------------------------------------------------------- |
| Agents           | Inspect connection status, issue or revoke enrollment links, and disable or re-enable any registered agent. |
| Channels         | Register, enable, or disable channels, assign adapter identities, and configure destinations.               |
| Routing          | Create, inspect, and remove session bindings. Edit subscriptions by agent, event type, and destination.     |
| Gateway defaults | Set gateway-wide policies such as the lifetime of new enrollment links.                                     |

For example, to receive infrastructure alerts, select `infrastructure`,
the Telegram destination, and the event types. The gateway validates and
saves the [subscription](#gateway-routing-policy) even if the agent is
offline. The next matching event can open a topic without a prior binding.

Disabling an agent closes its tunnel and blocks new connections and event
submissions. It leaves local execution and saved routes intact. Disabling
a channel stops new commands and deliveries through that channel. Neither
operation redirects messages to another destination.

## Configuration boundaries

The registry and routing examples describe gateway state managed through
the admin UI. Runtime settings, local keys, proxy headers, provider tokens,
and storage limits stay with their respective deployments.

### Agent environment

The owner deploying the infrastructure agent chooses its driver and
workspace. The gateway assigns its identity during registration. The
driver maintains the runtime connection independently of the gateway
connection.

```yaml
agent:
  name: Infrastructure Engineer
  description: Investigates service health and alerts
runtime:
  driver: pi
  cwd: /workspace
```

The agent environment also configures any monitoring inputs, schedules,
model access, and tool permissions. The gateway does not need copies of
these settings. An autonomous trigger and a user message can reach the same
runtime.

### Gateway registry

The owner generates a short-lived, single-use enrollment link
in the admin UI. The same setup works for a laptop and a cluster deployment.
If the agent endpoints have no access proxy, the link is the only
connection setting the owner supplies.

```text
$ agent-host connect
Enter connection URL: https://gateway.example.com/connect#<one-time-token>
```

The example shows the URL format. The prompt hides the input. Treat the
link as a secret. The host checks the HTTPS origin, extracts the fragment
locally, and sends the token only in the [enrollment request](agent-protocol.md#registration).
It saves the gateway origin, assigned agent ID, and certificate alongside a
protected local private key. Subsequent starts use `agent-host start` with
the saved identity. The link is discarded.

The gateway persists each identity and its public key in its registry.
It maps authenticated tunnels to registered IDs in memory. A disconnect
removes the live connection and leaves the registration, bindings, and
subscriptions intact. The gateway never dials an agent address. The examples
use `developer` and `infrastructure` as readable assigned IDs.

### Optional HTTP headers

An Agent Host connecting through an access proxy can supply HTTP headers in
its local configuration **before enrollment**. The map is empty by
default. Scope the values to the exact gateway host and port so a different
enrollment URL cannot receive them.

```yaml
gateway:
  origin: https://gateway.example.com
  httpHeaders:
    CF-Access-Client-Id: "${CF_ACCESS_CLIENT_ID}"
    CF-Access-Client-Secret: "${CF_ACCESS_CLIENT_SECRET}"
```

This example uses a [Cloudflare Access service token](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/)
with a Service Auth policy covering the agent endpoints. Supply both
environment variables through the host's secret store. The map accepts
other custom header names as well. The Access credentials authorize
passage through the proxy. The gateway verifies the agent separately.

Apply the headers to registration, every [WebSocket upgrade](https://developers.cloudflare.com/network/websockets/)
including reconnects, and every event POST including retries. Keep them
out of AHP frames, event payloads, logs, and delivery jobs. Reject missing secret
values and origin mismatches. Reject attempts to override the host's
signature, digest, routing, framing, or WebSocket handshake headers
regardless of case. Do not follow redirects with credentials.

### Storage durability

Each process owns its persistent local storage. The Agent Host saves its
outbox alongside host state. The gateway keeps events, routing state,
commands, jobs, and results in one database so related changes can commit
together. Telegram keeps its own update log, provider mappings, and
unconfirmed results. No process needs access to another process's files.

Use [SQLite WAL mode with `synchronous=FULL`](https://www.sqlite.org/pragma.html#pragma_synchronous)
on persistent local volumes. Verify WAL mode and set the synchronous
mode on every writer connection. Native agents may use another store
with equivalent durability. Keep transactions short. Never hold a write
transaction open during a long poll or a call to another process.

If a write or sync fails, withhold the corresponding acknowledgement.
Resume from the last durable state after recovery. This assumes storage
that honors flushes and survives the power cut. A single local copy
cannot recover from loss of the underlying disk.

### Capacity and backpressure

Set local limits for event size and queued bytes. Reserve disk space
for the WAL, processing accepted events, and recording results. Expose
queue depth, oldest pending age, free space, and blocked or failed work
to the operator even when Telegram is unavailable.

| Component | Behavior under pressure                                                                                                                                                          |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Agent     | Keep unconfirmed events. Pause new work before the outbox fills and surface any failure to persist an event locally.                                                             |
| Gateway   | Refuse new events with a retryable response before exhausting the reserve. Continue draining accepted work and returning receipts for verified duplicates while storage permits. |
| Adapter   | Pause claims and provider operations if results cannot be saved. Stop advancing the polling offset if incoming updates cannot be committed.                                      |

Never evict pending events, unfinished jobs, or unconfirmed results to
make room. Reclaim completed payloads once no dependent work needs them.
Keep compact event identities, content digests, receipts, and terminal
job records for as long as retries are possible. With unbounded retries,
these records cannot expire on a timer. See [delivery guarantees](routing.md#delivery-guarantees).

### Gateway routing policy

The owner configures a destination on each channel. A subscription selects
which events should reach a destination even when a session has no binding.

```yaml
channels:
  - id: telegram
    enabled: true
    destinations: [tg-personal]
subscriptions:
  - agent: infrastructure
    events:
      - attention.requested
      - permission.requested
    channel: telegram
    destination: tg-personal
```

The [Telegram adapter](channels.md#telegram-deployment) resolves
`tg-personal` to the owner's private chat. Only the adapter stores Telegram
identifiers. The gateway checks that the channel is enabled and that the
destination belongs to it before forwarding content.

## Configuration versus live state

Creating a topic, switching an active runtime session, or resolving a
permission request does not require editing these examples. The agent
reports live session state. The gateway records bindings and delivery
progress as interactions occur. The adapter tracks provider-specific
message references. See [state ownership](routing.md#state-ownership).
