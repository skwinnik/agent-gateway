# Agent Gateway architecture

One administrator manages the gateway. A single Telegram bot can serve
several private chats and groups. Each chat has its own list of allowed
agents. Agents run in isolated environments on local computers or in a cluster.

## Public repository and releases

Agent Gateway is a public open-source project. Keep personal data, secrets,
and private deployment details out of the repository and its history.
Use fictional identities, synthetic data, and placeholders in documentation,
configuration examples, and test fixtures. Supply deployment settings and
credentials at runtime. Keep local paths, real chat IDs, session transcripts,
logs, and databases out of commits and release artifacts.

Each component intended for public distribution can ship as a versioned
package on the public npm registry, a versioned container image on Docker Hub,
or both. Publish only explicitly selected components. Before publishing,
inspect the package tarballs and image layers, including their metadata,
for private information.

## Access model

A **channel** is an integration such as a Telegram bot. A **destination**
identifies where the adapter receives commands or delivers messages.
The administrator [assigns agents to each chat](architecture/components.md#gateway-routing-policy).
A topic inherits the access of its parent chat.

| Chat on the same bot | Who can use it            | Allowed agent        |
| -------------------- | ------------------------- | -------------------- |
| Alex's private chat  | Alex                      | `developer`          |
| Family group         | All group members equally | `family-assistant`   |
| Sam's private chat   | Sam                       | `personal-assistant` |

Alex can use the family assistant in the group. In Alex's private chat,
`/agents` lists only `developer`. Neither chat can discover Sam's agent,
read its history, or answer its requests. Group members share access to
the group's agent, including the ability to approve tool calls.

Access applies to the agent and its sessions. Assigning the same agent to
multiple chats shares its session history and pending requests with those
chats. Use separate agents for independent histories. A binding or
subscription can only route work within [these permissions](architecture/routing.md#destination-access).

The administrator can inspect all agents and sessions through a separate
[admin interface](architecture/channels.md#administrative-access) protected
by Cloudflare Access. The administrator's Telegram chats follow the same
rules as everyone else's. The gateway has no local user accounts or roles.

## Design guide

The design fixes the responsibilities of the layers, the ownership of
session state, and how users and agents can initiate conversations. The
examples below illustrate those decisions. Package names, configuration
keys, event payloads, and Telegram commands are proposals. The examples
do not describe a working deployment or a published Gateway API.

| Document                                                       | Questions it answers                                                                                   |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| [Project layout and configuration](architecture/components.md) | How does an agent register and connect? Who configures the runtime and notification destinations?      |
| [Administration](architecture/components.md#administration)    | Which settings can the administrator change across the gateway?                                        |
| [Agent protocol](architecture/agent-protocol.md)               | What must an agent expose? How does the gateway distinguish an accepted command from a completed turn? |
| [Session state and routing](architecture/routing.md)           | How does an event reach the right destination? What survives a disconnect?                             |
| [Gateway API and Telegram](architecture/channels.md)           | How does a user open a session, follow progress, and respond to a request?                             |

The interaction examples below follow two agents. A user asks
`developer` to investigate a test failure. Separately, `infrastructure`
detects a memory alert and contacts the user before any channel has
been bound to its session.

## Architecture decisions

- **Agent connection.** Every Agent Host and native agent enrolls with a
  [one-time link](architecture/components.md#gateway-registry) and initiates
  all connections to the gateway on port 443. Local and cluster agents use
  the same flow. They need no inbound port or VPN.
  Agent Hosts can send [custom HTTP headers](architecture/components.md#optional-http-headers)
  to pass through access proxies such as Cloudflare Access.
- **Agent protocol.** The agent opens a reverse WebSocket tunnel (WSS).
  Inside it, the gateway remains the [Agent Host Protocol (AHP) client](architecture/agent-protocol.md#protocol-choice)
  and the agent serves sessions, commands, live progress, and human input.
  The gateway supports [one approval per tool call](architecture/agent-protocol.md#tool-approvals).
- **Commands.** Each binding fixes the target session and chat. The gateway
  [records commands before dispatch](architecture/routing.md#command-recovery)
  and never automatically repeats a command whose outcome is unknown.
- **Event delivery.** Each agent keeps a persistent outbox and retries
  [significant events](architecture/agent-protocol.md#event-ingress) over HTTPS.
  The gateway acknowledges an event only after it commits the event and
  its pending routing state to SQLite. It creates [durable delivery jobs](architecture/routing.md#delivery-guarantees)
  independently of the AHP connection.
- **Channels.** Telegram runs as an [independent application](architecture/channels.md#telegram-deployment).
  It [claims jobs](architecture/channels.md#channel-delivery) by HTTPS long
  polling and reports results through the Gateway API. Telegram, Web, and
  CLI clients use HTTPS for commands and Server-Sent Events (SSE) for live progress.
- **Administration.** [`apps/gateway-admin`](architecture/components.md#administration)
  manages gateway configuration through the Gateway API over HTTPS.
  [Cloudflare Access](architecture/channels.md#administrative-access)
  restricts both the UI and the administrative API to the administrator.

## Layers

```text
  Telegram bot             Web UI           CLI
       |                      |              |
  apps/telegram               |              |
  (own SQLite)                |              |
       |                      |              |
       +------------ Gateway API (HTTPS/SSE)-+
                              |
                        +-----+-----------+               Admin via Cloudflare Access
                        |  apps/gateway   |<--- HTTPS --- apps/gateway-admin
                        |  Tunnel relay   |
                        |  Event ingress  |     Gateway SQLite
                        |  Event routing  |<--> Registry, routes, commands
                        |  Job claims     |     Events, jobs, results
                        +-----------------+
                           ^           ^
                           |           |
                      WSS tunnel   HTTPS events
                           |           |
                  +--------+-----------+-------+
                  |              |             |
             Agent Host     Agent Host    Custom agent
             + outbox       + outbox      + outbox
                  |              |
                Codex            Pi
```

### Agents and Agent Hosts

Each agent has a logical identity, a role, and its own execution environment.
Two agents can use the same runtime with different workspaces, credentials,
and tools. An agent may wait for tasks, act autonomously, or do both.
All three behaviors use the same contract.

An **Agent Host** exposes a runtime such as Codex, Claude Code, or Pi
through an AHP server and submits significant events to the gateway.
It runs inside the agent's isolation boundary and maintains the local
connection to the runtime. For example, a host can keep a Pi RPC process
running while the host reconnects. A custom agent can implement both
interfaces directly.

The runtime driver provides the agent with [tools for human interaction](architecture/agent-protocol.md#human-interaction-tools).
The agent can send a one-way notification, start a conversation without
waiting for a reply, or ask a question and wait for an answer. The driver
chooses the tool names and implementation. The gateway decides where to
deliver each interaction. The agent needs no knowledge of the gateway,
channels, or destinations.

The agent side owns execution, conversation history, and outstanding requests
for human input. Disconnecting a channel or restarting the gateway must not
cancel a running task. Runtime credentials and direct workspace access stay
inside the agent's environment.

### Gateway

The gateway accepts outbound tunnels from registered agents. It maintains
a durable registry of identities and a live mapping to authenticated
connections. It indexes sessions and routes commands and events. It verifies
the calling channel, the destination, and its access to the target agent.

The gateway owns registrations, destination access policies, bindings, subscriptions,
commands, accepted events, and delivery jobs. It can rebuild its view of sessions
from connected agents. It must persist routing, command, and delivery data
independently because agents cannot reconstruct that information.

### Admin UI

The administrator uses `apps/gateway-admin` to enroll agents, configure channels,
assign agents to destinations, and manage notification routes. The UI lists every registration,
including offline agents and channels without bindings. The gateway stores
and enforces the configuration even when the admin UI is unavailable.

The admin UI uses shadcn/ui components and the `dashboard-01` block as
the starting layout. To add the block in `apps/gateway-admin`, run

```sh
npx shadcn@latest add dashboard-01
```

### Channels

A channel adapter translates between a human-facing interface and the
Gateway API. The gateway runs without any channel SDK or bot credentials.
It routes deliveries and tracks their outcomes using opaque destination
references. Each adapter owns its provider identifiers,
credentials, and storage.

The Telegram application handles bot updates, topics, message formatting,
streaming edits, and action buttons. It can restart independently while
the gateway maintains its agent connections and serves other clients.

Telegram uses one topic per bound session in a private chat or topic-enabled group.
Removing a topic or binding only affects that destination. Stopping a task
requires an explicit action on the session.

## Contracts

| Contract            | Client                     | Responsibilities                                                                                                                     |
| ------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Agent ingress       | Agent Host or native agent | Register once, open the reverse tunnel, and retry events over HTTPS until receipt                                                    |
| AHP                 | Gateway                    | Discover sessions, synchronize live state, send input, and respond to requests                                                       |
| Channel delivery    | Channel adapter            | Claim authorized jobs under a lease, resolve destinations, and report provider results over HTTPS                                    |
| Gateway API         | Channel adapter            | List accessible agents and sessions, manage bindings and subscriptions, send messages, receive updates, and resolve pending requests |
| Gateway API (admin) | Admin UI                   | Inspect all sessions, manage registrations, and configure access, routing, and gateway settings                                      |

Agents advertise supported operations. Reading saved history, resuming a
conversation, and attaching to a running turn are distinct capabilities.
Users can perform supported operations on agents allowed in their current chat.

## Sessions and routing

A **session** is a conversation owned by one agent. The gateway identifies it
by the agent identity and the AHP session URI. A [binding](architecture/routing.md#identity-and-relationships)
pins the chat selected for that destination. A **turn** is one cycle of
work in that chat.
Messages, tool activity, and requests for human input can occur during a turn.

Two relationships determine where the gateway delivers events.

| Relationship | Meaning                                                                                                      | Example                                                                  |
| ------------ | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| Binding      | Connects a specific chat in a session to a destination. A session can have several bindings.                 | Show the developer's current session in a Telegram topic and a web view. |
| Subscription | Selects events from an agent for delivery to a destination, including events from sessions without bindings. | Notify the user when the infrastructure agent needs attention.           |

An event records something that happened. The gateway decides whether to
notify the user. A **pending request** represents a decision or input the
agent still needs. The user can find outstanding requests even after missing
the original notification. Once a request is resolved, other channels should
reflect the outcome and reject stale responses.

### Human-initiated interaction

1. A user selects an allowed agent in Telegram and opens an existing session or creates one.
2. The gateway verifies destination access and binds the session and its current default chat to a Telegram topic.
3. The user sends a message. The gateway checks the original binding before dispatch.
4. The agent reports progress and the final reply. Each bound channel renders the updates it supports.

### Agent-initiated interaction

1. During a scheduled check, the infrastructure agent detects a problem and uses a driver-provided tool to request attention.
2. The Agent Host saves the alert in its outbox and posts it over HTTPS. The gateway commits it, returns a receipt, then matches it against subscriptions.
3. The adapter claims a destination request, creates a Telegram topic, and returns its reference. The gateway saves the binding and queues the alert for that destination.
4. Once the gateway verifies the bound chat through AHP, the user can reply in that topic.

### Recovery

During a gateway outage the agent keeps working while its outbox has
[capacity](architecture/components.md#capacity-and-backpressure). It reopens
its tunnel using saved credentials and retries event submission independently.
AHP replays actions or
supplies snapshots to restore the current view of each session.

The gateway resumes routing pending events and offers jobs with expired
leases again. The adapter recovers saved provider results independently.
An alert raised and cleared during an outage can still reach the user
before the tunnel returns. Decisions require current AHP state.
[At-least-once delivery](architecture/routing.md#delivery-guarantees) applies
to events and jobs. Commands with uncertain outcomes remain blocked.

The recovery check is to disconnect the gateway during the developer's
turn and let the infrastructure agent raise a request. After reconnecting,
the user sees the ongoing work in the developer topic and the pending
request in the infrastructure topic. Neither task restarts.

## Scope

The current scope covers human interaction with agents and administration
of the gateway. Agent-to-agent communication,
task orchestration, scheduling, cluster provisioning, and runtime configuration
remain outside the gateway.
