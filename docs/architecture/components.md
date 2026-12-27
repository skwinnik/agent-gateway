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
  telegram/            Run the bot, handle topics and callbacks, and render deliveries
  agent-host/          Run a driver, serve AHP over an outbound tunnel, and post events

packages/
  gateway-core/        Authorization, session index, bindings, and routing
  gateway-client/      Interface used by channels to call the Gateway API
  channel-protocol/    Shared delivery job, destination, and result types
  agent-connection/    Enrollment, credentials, outbound WSS, and authenticated HTTPS requests
  agent-events/        Shared event payloads and publication receipts
  protocol-client/     Standard AHP client and state synchronization
  protocol-server/     Standard AHP server and runtime adaptation
  driver-codex/        Codex App Server integration
  driver-claude/       Claude Agent SDK integration
  driver-pi/           Pi RPC or SDK integration
  driver-acp/          Integration for ACP-compatible runtimes
```

The gateway core should have no dependency on a bot library or a particular
runtime SDK. A driver translates runtime-specific behavior into the
[agent contract](agent-protocol.md). A channel adapter translates user
actions into the [Gateway API](channels.md). Adding a driver should leave
Telegram unchanged. Adding a channel should leave existing agents unchanged.

A native agent can implement [registration, tunneling, and event submission](agent-protocol.md)
directly. The Agent Client Protocol (ACP) driver connects compatible
runtimes to the host. Only the gateway translates agent events into NATS
publications.

The gateway publishes channel jobs without importing an adapter.
`apps/telegram` uses `gateway-client` and `channel-protocol`. It owns the bot
SDK, bot token, and a separate SQLite database on persistent storage.
The gateway and the adapter can deploy independently.

## Configuration boundaries

The YAML examples separate the agent environment, the gateway's registry,
shared JetStream resources, and the operator's routing policy.

### Agent environment

An operator deploying the infrastructure agent chooses its driver and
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

An authorized operator generates a short-lived, single-use enrollment link
in the gateway. The same setup works for a laptop and a cluster deployment.
For a gateway without an access proxy, this link is the only connection
setting the operator supplies.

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
out of AHP frames, event payloads, logs, and NATS. Reject missing secret
values and origin mismatches. Reject attempts to override the host's
signature, digest, routing, framing, or WebSocket handshake headers
regardless of case. Do not follow redirects with credentials.

### NATS JetStream

The deployment provisions two file-backed work queues. The gateway pulls
agent events and publishes delivery jobs. The Telegram application pulls
only its assigned jobs. These settings illustrate the two streams and their
durable pull consumers.

```yaml
nats:
  server: tls://nats.agents.example:4222
  streams:
    - name: AGENT_EVENTS
      subjects: ["agents.*.events"]
      storage: file
      retention: workqueue
      max_age: 0
      discard: new
      consumer:
        durable_name: gateway
        ack_policy: explicit
        deliver_policy: all
    - name: CHANNEL_DELIVERIES
      subjects: ["channels.*.deliveries"]
      storage: file
      retention: workqueue
      max_age: 0
      discard: new
      consumer:
        durable_name: telegram
        filter_subject: channels.telegram.deliveries
        ack_policy: explicit
        deliver_policy: all
```

[Work queue retention](https://docs.nats.io/learn/jetstream/retention-policies)
removes each message when its assigned consumer acknowledges it. The [stream settings](https://docs.nats.io/reference/jetstream/api/stream/create)
disable age-based expiry and reject new writes at capacity to preserve
unacknowledged events. The publisher keeps rejected writes for retry.

JetStream stays private to the deployment. Agents receive neither broker
addresses nor NATS credentials. Use TLS and [subject permissions](https://docs.nats.io/learn/security/authorization)
to restrict publication on `agents.*.events` to gateway event ingress.
The gateway assigns IDs that fit one subject token and selects the subject
from the authenticated identity. For example, events from `infrastructure`
go to `agents.infrastructure.events`. The gateway consumer reads this
trusted subject to identify the source.

Only the gateway publishes to `channels.*.deliveries`. Give the Telegram
application credentials scoped to fetching and acknowledging jobs on its
provisioned consumer. It has no access to agent events, AHP credentials,
or the gateway database. Its [Gateway API identity](channels.md#gateway-api-responsibilities)
is restricted to the same channel.

### Gateway routing policy

The gateway associates a user with a channel account and an authorized
destination. A subscription selects which events should reach that
destination even when a session has no binding yet.

```yaml
users:
  - id: operator
    accounts:
      - channel: telegram
        account: tg-operator
        destination: tg-personal
subscriptions:
  - user: operator
    agent: infrastructure
    events:
      - attention.requested
      - permission.requested
    destination: tg-personal
```

Here `tg-operator` identifies the linked sender and `tg-personal` identifies
the destination. The Telegram adapter resolves these references to provider
identifiers. The event names filter the events the gateway receives from
JetStream. The notification subscription grants no access by itself.
The gateway checks the user's rights and the destination before forwarding content.

## Configuration versus live state

Creating a topic, switching an active runtime session, or resolving a
permission request does not require editing these examples. The agent
reports live session state. The gateway records bindings and delivery
progress as interactions occur. The adapter tracks provider-specific
message references. See [state ownership](routing.md#state-ownership).
