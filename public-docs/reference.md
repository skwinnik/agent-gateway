# Reference

## Telegram commands

These commands are proposed and may change before release.

| Command     | Purpose                                       |
| ----------- | --------------------------------------------- |
| `/agents`   | Choose an agent available in this chat.       |
| `/new`      | Start a conversation with the selected agent. |
| `/sessions` | Find existing conversations.                  |
| `/attach`   | Show an existing conversation in a topic.     |
| `/pending`  | Review unanswered requests.                   |

See the [guides](guides.md) for examples of how to use these commands.

## Gateway image identity

Live image publication is still pending verification. Once an image is verified,
use `docker.io/<namespace>/agent-gateway@sha256:<checked-digest>`, replacing the
placeholders with its published namespace and verified digest. The digest selects
the checked content even if a tag later changes.

The publisher uses ordinary registry pull,push access and supports Docker Hub
creating the repository with the first real image push. Precreation and
server-side immutable tags are not required. Success requires anonymous manifest
readback of both the full-SHA tag and digest reference. Participating publishers
serialize across commits, but external writers can still race; immutable tags
are optional additional protection.

## Local application commands

See [local development](local-development.md) for independent build, start and probe
commands. With all administrative settings absent, the gateway serves only
`GET /healthz` and `GET /revision` on port 8080; other requests that reach the
request handler return `404`. Node's HTTP parser can reject malformed requests
before they reach the handler, with different status codes or headers.
The opt-in [administrative boundary](access.md#exact-routes-and-denials) adds
per-request authorization checks for five exact GET routes and, with registry
storage enabled, five registry routes.
The [protected status walkthrough](local-development.md#protected-gateway-status)
covers the page, its three assets, the same-origin API, both read-only status
fields and Refresh failure recovery.
See [channels and chat access](channel-access.md) for the channel setting,
management routes and adapter check contract.

Agent Host and Telegram provide offline usage with no arguments or `--help`.
Their explicit `check --gateway <origin>` command validates both gateway probes
within one five-second check deadline, with a 1 KiB limit per body. See the
[diagnostic commands](local-development.md#agent-host-and-telegram-diagnostics)
for origin syntax, examples and failure behavior.

Gateway Admin uses loopback port 5173 for development and 4173 for preview.
See the [standalone admin entry](local-development.md#standalone-admin-entry)
for commands and scaffold limitations. This standalone application has no
administrative privileges or gateway API requests. The Telegram commands above
describe future chat functionality.

### Agent Host commands

Pass these arguments to `pnpm --filter '@agent-gateway/agent-host' run start`
after building the Host. `--state-dir` takes the absolute protected directory
used for enrollment.

| Arguments                                  | Purpose                                                          |
| ------------------------------------------ | ---------------------------------------------------------------- |
| `--help`                                   | Show offline usage and exit.                                     |
| `connect --state-dir <absolute-directory>` | Enroll using an invitation entered at the hidden prompt.         |
| `start --state-dir <absolute-directory>`   | Check saved identity offline once and exit; no tunnel is opened. |
| `tunnel --state-dir <absolute-directory>`  | Keep a signed outbound WSS connection open using saved identity. |

See the [operator walkthrough](guides.md#open-an-agent-tunnel). Malformed
`tunnel` arguments exit `1` before connecting. Missing or unavailable identity
and invalid proxy configuration instead pause the process with a neutral reason;
stop it with Ctrl+C or SIGTERM, correct the cause and restart. Graceful shutdown
exits `0`, including after a pause; that exit code does not prove readiness.

## Administrative settings

These four environment settings apply only when the gateway starts serving.
Leaving all four absent disables administration. Any explicit empty value,
incomplete combination or invalid value prevents startup before storage opening
or listening:
exit `1`, with only `gateway: administrative configuration invalid` on stderr.
Values are not trimmed or silently normalized. To disable administration, remove
all four settings before the next start; removing only some prevents startup.

| Setting                 | Accepted value                                                                                                                                                                                                 |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GATEWAY_ADMIN_HOST`    | A lowercase DNS name without a port, scheme or trailing dot, such as `console.example.test`.                                                                                                                   |
| `GATEWAY_ACCESS_ISSUER` | Exactly `https://<team>.cloudflareaccess.com`, where `<team>` is one lowercase DNS label. No credentials, port, trailing slash, path, query or fragment.                                                       |
| `GATEWAY_ACCESS_AUD`    | Exactly 64 lowercase hexadecimal characters (`0`–`9`, `a`–`f`). This is the gateway's locally supported audience profile, not a guarantee about all Cloudflare audience formats.                               |
| `GATEWAY_ADMIN_EMAIL`   | One ASCII mailbox, 1–254 characters in total, with exactly one `@`, a dot-atom local part of at most 64 characters and a DNS domain. The entire signed email must match exactly, including case in both parts. |

DNS names have at most 253 characters. Each nonempty label has 1–63 ASCII letters,
digits or hyphens, beginning and ending with a letter or digit. Empty labels,
underscores, trailing dots and IP literals are rejected. Email domains may use
uppercase letters; the host and issuer may not.

The mailbox local part consists of nonempty atoms separated by single dots.
Each atom may contain ASCII letters, digits and these punctuation characters:

```text
!#$%&'*+/=?^_`{|}~-
```

Leading, trailing or consecutive dots are invalid. Quoted local parts, display
names, address lists, whitespace, control characters and non-ASCII characters
are rejected.

See [required human claims](access.md#required-human-assertion),
[cache and revocation limits](access.md#signing-key-cache-and-access-delays) and
[external prerequisites](access.md#external-prerequisites) before configuring
administrative access.

`GATEWAY_CHANNEL_HOST` is a separate, optional lowercase DNS Host for
channel access. It requires these four settings and writable gateway storage.
Its complete validation and role separation are in
[channels and chat access](channel-access.md#configure-separate-roles).

### Agent enrollment origin

`GATEWAY_AGENT_ORIGIN` enables the registry only when the four administrative
settings above are valid and the gateway starts with an existing gateway store
via `--state-dir`. It must be an exact HTTPS origin with a lowercase DNS name,
no port, path, query, fragment, credentials or trailing slash, and a different
host from `GATEWAY_ADMIN_HOST`; for example, `https://agent.example.test`.
If absent, registry routes are unavailable and the existing diskless or
configured gateway behavior remains. An invalid combination exits
`1` with `gateway: agent origin configuration invalid` before listening.
Offline gateway help and storage commands do not read this setting. TLS must
validate for native hosts. The setting does not disable TLS checks. See
[enrollment](guides.md#enroll-an-agent-host).

## Registry administration API

These exact routes exist only when enrollment is configured. Each requires
the designated human `Cf-Access-Jwt-Assertion`, the exact admin `Host`, and
returns `Cache-Control: no-store`. Mutations additionally require exactly one
`Origin: https://<admin-host>` and `Content-Type: application/json`. Use the
protected page for routine work; API clients must supply their own valid human
assertion. There is no redirect, preflight or query variant.

| Request                                   | JSON request                          | Success                                              | Other outcome                                        |
| ----------------------------------------- | ------------------------------------- | ---------------------------------------------------- | ---------------------------------------------------- |
| `GET /api/admin/registry`                 | No body                               | `200` with `defaultTtlMinutes`, `links` and `agents` | Denied or unavailable; no secret values returned.    |
| `PUT /api/admin/registry/defaults`        | `{"ttlMinutes":15}`                   | `200` with `{"defaultTtlMinutes":15}`                | `400` outside integer range 1–60.                    |
| `POST /api/admin/registry/links`          | `{}`                                  | `200` with `id`, `expiresAt`, `url`                  | `409` if capacity is reached.                        |
| `POST /api/admin/registry/links/revoke`   | `{"id":"<link-id>"}`                  | `200` with `{"revoked":true}`                        | `404` if no active link matches.                     |
| `POST /api/admin/registry/agents/disable` | `{"id":"<agent-id>","disabled":true}` | `200` with `id` and `disabled`                       | `404` if no agent matches. Use `false` to re-enable. |

IDs are UUIDs; times are Unix milliseconds. A registry snapshot lists only
active, unexpired links as `{id, createdAt, expiresAt}` and agents as
`{id, createdAt, disabled, online}`. `online` is currently always `false`.
The link URL is returned once and never appears in later reads. The initial
link lifetime is 15 minutes; updates affect later links. Limits are 100 active
links and 1,000 enrolled agents. Invalid bodies return `400`; missing or wrong
mutation Origin returns `403`; unavailable storage returns `503`. A commit can
succeed before a response is lost, so read the registry before retrying. If an
issued URL was lost, it cannot be recovered; revoke its listed ID if present,
then issue a new link.

## Native enrollment wire contract

An independent native client sends exactly `POST /api/agent/register` to the
configured agent HTTPS origin, with its exact `Host`,
`Content-Type: application/json`, and JSON
`{"token":"<token>","csrPem":"<PEM CSR>"}`. The
token is the 32-byte canonical base64url fragment of the one-use
`https://agent.example.test/connect#<token>` invitation; the fragment is never
sent in the HTTP target. The client must validate the server TLS certificate
and follow no redirects. A single five-second deadline and an 8 KiB request
body limit apply; at most eight registrations can be active.

The CSR is canonical PEM `CERTIFICATE REQUEST` containing a P-256 EC public key,
an ECDSA with SHA-256 proof of possession, no subject fields, attributes or
requested extensions. The private key remains on the host. A successful `201`
JSON response contains exactly `agentId`, `certificatePem` and
`issuerCertificatePem`. The leaf certificate identifies the UUID agent ID in
its CN and `URI:urn:agent-gateway:agent:<agent-id>` SAN, with client-auth EKU.
Validate the issuer chain, certificate constraints, ID, validity and leaf public
key against the CSR before storing the result; pin the issuer fingerprint with
the host identity. An invalid request or CSR returns `400`; a spent, expired or
revoked link returns `409`; capacity or storage failure may return `409` or
`503`. A lost `201` may still mean enrollment committed. Use
[safe recovery](guides.md#enroll-an-agent-host) rather than replaying the link.

## Agent Host proxy header configuration

If your Agent Host must pass an access proxy, set `AGENT_HOST_CONFIG_FILE` to a
local regular file before `connect` or `tunnel`. The optional file is UTF-8 JSON with exactly
one top-level `gateway` object containing exactly `origin` and `httpHeaders`:

```json
{
  "gateway": {
    "origin": "https://agent.example.test",
    "httpHeaders": {
      "CF-Access-Client-Id": "${PROXY_CLIENT_ID}",
      "CF-Access-Client-Secret": "${PROXY_CLIENT_SECRET}"
    }
  }
}
```

Replace the fictional origin with your configured agent origin and supply both
environment variables to the Agent Host process. Values in `httpHeaders` must
be exact `${NAME}` environment references, never literal credentials. An empty
map is valid; omitting `AGENT_HOST_CONFIG_FILE` sends no extra headers. The file
is limited to 8 KiB and 16 distinct header names of at most 128 characters each.
Each resolved value must be
nonempty printable ASCII, at most 1,024 characters. Duplicate keys, missing
environment values, invalid names and protocol-controlled names are rejected
before registration. Protected names include `Host`, `Signature`,
`Signature-Input`, `Content-Digest`, `Content-Length`, `Content-Type`,
`Transfer-Encoding`, `Connection`, `Upgrade`, `Authorization`, `Forwarded`,
`Origin`, `Digest`, `TE`, `Trailer`, `Expect`, `Keep-Alive`, `Sec-WebSocket-*`
and `X-Forwarded-*` (case-insensitive). For signed attempts, proxy headers and
protocol headers must fit together within 8 KiB.

The origin must be a canonical HTTPS DNS origin without a port, path or trailing
slash. The Host applies headers to registration. Its signed-request preparation
API can apply the same configuration to later attempts when the caller supplies
it. Each request must use the same scheme, hostname and effective port 443;
later attempts must also match the saved enrollment origin. Requests use the
public origin as `Host` and TLS server name; a proxy must preserve that raw
authority and the request body. The Host does not follow redirects, so proxy
credentials are not sent to another origin. These headers permit proxy transit;
they do not authenticate the agent to the gateway. Keep the file and resolved
environment values private.

The `tunnel` command loads this same configuration for actual WSS
attempts and reconnects. WSS uses the equivalent HTTPS origin on port 443;
the configured origin must match the saved enrollment origin. Proxy headers
appear only in the HTTP handshake, never in protocol messages or local
status. TLS certificate and hostname checks remain required; redirects
pause attempts without forwarding credentials.

## Signed agent request contract

This wire contract is for developers of native clients using an enrolled P-256
key and its registered leaf certificate. The Agent Host `tunnel` command sends signed upgrades; `start` only checks
identity offline. Native clients must also complete the WebSocket handshake
and AHP initialization. Signing an event does not deliver it.

The two exact request attempts are a WebSocket upgrade `GET /api/agent/tunnel`
and `POST /api/agent/events`, both at the configured agent HTTPS origin. Use one
raw `Host` equal to the lowercase public DNS authority without a port. A TLS
terminating proxy must preserve this Host, the raw target and event body; an
internal proxy address or `X-Forwarded-*` header cannot replace signed authority.
No query, trailing slash or alternate method is part of this profile. Do not
follow redirects.

Each request carries exactly one RFC 9421 `Signature-Input` and `Signature`
with label `agent`, algorithm `ecdsa-p256-sha256`, and `keyid` equal to the
lowercase SHA-256 hex fingerprint of the registered leaf certificate DER. Sign
`@method`, `@authority`, `@path` in that order. For an event, also sign
`content-digest` after those three components. Use integer Unix-second
`created` and `expires` parameters and a fresh 32-byte random nonce encoded as
43-character unpadded base64url. The proof must be no more than five minutes
old, no more than 30 seconds in the future, unexpired, and valid for at most
five minutes from creation. An event must have exactly one RFC 9530
`Content-Digest` in the form `sha-256=:<base64 SHA-256 of exact body bytes>:`.
The event body limit is 64 KiB; the request header limit is 8 KiB.

The gateway verification code checks the certificate fingerprint, registered
issuer, client purpose, validity, agent ID and public-key binding. A disabled
registry identity cannot authenticate; re-enabling the same valid identity
restores eligibility. The gateway's replay store admits a nonce once per
certificate and retains it across restarts through its validity window. For
every retry or reconnect, create a fresh nonce and signature. For an event
retry, keep the same event bytes and calculate the digest over those bytes
again. Never reuse a previous proof, even if its response was lost.

For requests that reach the configured agent handler:

- `101 Switching Protocols` opens a valid signed WebSocket upgrade. Protocol
  readiness still requires [initialization](#protocol-roles-and-readiness).
- `501 Not Implemented` on an authenticated event means its nonce was recorded,
  but the event was not accepted or acknowledged. There is no delivery receipt.
- `403 Forbidden` denies the attempt, including invalid signatures, replayed
  proofs and disabled registrations. Event verification saturation also returns
  `403`.
- `503 Service Unavailable` on an upgrade is retryable: all 64 verification
  slots or all 256 tunnel slots may be occupied. Verification overload does not
  spend a nonce; a nonce recorded before tunnel-capacity rejection remains spent.
  Always use fresh proof for the next attempt.

A wrong authority or target grants no agent access. A connection can close
without a response on timeout; never infer delivery from a missing response.

## Agent tunnels

The Host dials `wss://agent.example.test/api/agent/tunnel`, substituting
its saved agent hostname, on port 443. Each attempt uses a fresh signed
HTTPS upgrade with the exact saved authority. There is no separate tunnel URL
setting. `start` remains offline.

### Protocol roles and readiness

For native integrations, the gateway accepts the WebSocket but acts as the
Agent Host Protocol (AHP) client. The Host or native agent dials the WebSocket
and acts as the AHP server. This implementation supports the `0.3.0`
observation subset (initialize, reconnect, ping, listSessions, subscribe and
unsubscribe), pinned to upstream commit `47e5e83367002182b13cbd5acb6587790edda77a`:
[lifecycle](https://github.com/microsoft/agent-host-protocol/blob/47e5e83367002182b13cbd5acb6587790edda77a/docs/specification/lifecycle.md),
[commands](https://github.com/microsoft/agent-host-protocol/blob/47e5e83367002182b13cbd5acb6587790edda77a/types/common/commands.ts)
and [root state](https://github.com/microsoft/agent-host-protocol/blob/47e5e83367002182b13cbd5acb6587790edda77a/types/channels-root/state.ts).
A backend name in the catalogue cannot change the authenticated registry identity.

Each text message carries one JSON-RPC object. Binary messages, batches and
compression are unsupported. Use a standard WebSocket version 13 handshake
without a subprotocol or request body. For a fresh connection, the gateway sends `initialize` with a
request ID and these parameters:

```json
{
  "channel": "ahp-root://",
  "protocolVersions": ["0.3.0"],
  "clientId": "example-connection-1",
  "initialSubscriptions": ["ahp-root://"]
}
```

The client ID is nonempty, new for fresh initialization and reused only with
matching retained recovery state. An empty Host responds
with the matching request ID and this result:

```json
{
  "protocolVersion": "0.3.0",
  "serverSeq": 0,
  "snapshots": [{ "resource": "ahp-root://", "state": { "agents": [] }, "fromSeq": 0 }]
}
```

An empty `agents` catalogue is valid and advertises no runtime. Native catalogues
must use standard backend descriptors, including `provider`, `displayName`,
`description` strings and a `models` array. Each model requires `id`, `provider`
and `name` strings; unknown optional metadata is tolerated but not used to grant
capabilities. The gateway requires exactly one snapshot, for `ahp-root://`.
Sequence values must be nonnegative safe integers with `fromSeq <= serverSeq`.
A missing root snapshot, wrong response ID or unoffered version cannot establish readiness. Unsupported
version offers receive error code `-32005` with `data.supportedVersions`.

The agent answers `ping` with `params: {"channel":"ahp-root://"}` using the
matching ID and `result: null`, even before initialization. WebSocket control
ping/pong does not replace this AHP exchange. Unknown requests receive a
method-not-found error; optional notifications may be ignored within the limits.

### Observation recovery and coverage

The gateway keeps an ephemeral index keyed by verified registration and opaque
session URI. It discovers `listSessions` pages after every successful handshake,
reconciles catalogue notifications, and observes relevant sessions and chats,
including active non-default chats and pending input. Missing compact activity
metadata triggers bounded probes; unknown activity is not treated as idle.
There is no remote session API or conversation UI. Runtime drivers, execution
commands, approval responses, event outbox delivery and chat routing remain
unavailable.

On transport loss, retained observations become stale immediately. With matching
registration, credential eligibility, client ID, protocol version, subscriptions,
validated state and sequence, the gateway sends standard `reconnect` instead of
`initialize`. Native replay applies ordered actions once before buffered live
traffic; gaps in global sequence numbers are valid. Snapshot recovery replaces
each resource at its own sequence boundary. Removed or omitted session/chat
state cannot leave old active turns or pending input current. A disappeared
request means no longer pending, not proof of an approval or execution outcome.

The Host supports snapshot recovery from process-owned state, not a durable
replay journal. Its default root has `agents: []` and discovery returns
`items: []`. Neither subscription nor reconnect starts work. If the combined
recovery snapshot exceeds 1 MiB, the Host returns a bounded error; the gateway
can initialize afresh and subscribe to resources individually within the same
limits.

A gateway restart, expired/evicted cache or rejected resume takes the fresh
initialization and discovery path. Rejected resume permits one fresh fallback
on a new authenticated transport; malformed recovery is a protocol failure.
Every handshake restarts catalogue discovery from page one. Disable, credential
expiry or eligibility change, and gateway shutdown discard recovery authority.
Re-enable cannot resurrect old observation handles.

Readiness confirms the handshake, not complete discovery. Internal results track
freshness and coverage separately. Failed or limited discovery retains unconfirmed
entries without deleting them merely because they were unseen. A completed walk
reconciles absence, but is not an atomic historical snapshot of a changing peer.
Unknown relevant mutations invalidate affected observation and trigger bounded
resynchronization. History availability, active observation and continuation
eligibility are separate; none provides a command to execute or approve work.

| Observation resource           | Local bound                                                                                                                                                                      |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Catalogue per registration     | 1,024 sessions; requested pages of 100; at most 128 pages or 30 seconds per walk. Repeated cursors abort the walk. Larger non-paginating pages still share count/byte limits.    |
| Subscriptions per registration | 128 total root/session/chat resources including pending subscriptions; at most 64 chats and 256 pending input entries per session.                                               |
| Gateway aggregate              | 16,384 catalogue entries and 2,048 subscriptions; 8 MiB cached/staged bytes per registration and 64 MiB total. Disconnected cache is evicted first.                              |
| Staging per registration       | 2,048 notifications/actions and 2 MiB, inside the cache budget. Excess aborts the affected walk or recovery.                                                                     |
| Refresh and recovery           | 60-second catalogue refresh; retry after 30 seconds on failure; at most two resource resynchronizations per minute. Disconnected resume cache expires after five minutes.        |
| Unknown-activity probes        | At most 16 new probe subscriptions per refresh epoch, rotating across eligible sessions/chats and sharing RPC/subscription budgets. Retained active/pending work takes priority. |
| Host source                    | 1,024 sessions, 64 chats and 256 pending entries per session, 8 MiB observation state; 128 connection subscriptions and one captured catalogue walk per connection.              |

Capacity exhaustion leaves affected coverage incomplete or unavailable. Valid
native state can exceed these local limits; successful transport does not promise
universal snapshot compatibility. Session/chat subscriptions request
`view: {"turns": 0}` to avoid unnecessary history, while still validating any
history supplied within limits. These observations cannot recover a lost Host
runtime or guarantee execution after process loss.

### Tunnel failures and limits

Host status appears locally on stderr: `connecting`, `initializing`,
`ready`, `closing`, `retrying`, `paused`, `stopping` and `stopped`. `ready` follows
successful initialization or reconnect. `closing` means the Host is no longer
ready and is waiting for the peer's close outcome before deciding whether to retry
or pause.
Retry status includes a delay and neutral reason; pause status
includes a reason and explicit restart guidance. These names do not specify
exact output lines. Status omits credentials, headers, IDs and peer payloads;
it does not add a remote status API or an online indicator in the admin page.

| Situation                                                                                                                                      | Behavior and operator action                                                                                                                                      |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Network loss, dial timeout, Host heartbeat timeout, temporary server failure or upgrade `503`                                                  | Automatic retry with fresh proof. Wait for the reported delay.                                                                                                    |
| Invalid configuration or credentials, TLS trust failure, redirect, access-proxy or gateway denial, incompatible protocol or protocol violation | Pause attempts. Stop the process, correct the cause and explicitly restart it. Keep TLS verification enabled.                                                     |
| Another accepted connection uses the same identity                                                                                             | The older connection closes with `4001` and pauses. Restart only the intended Host. Failed initialization of the replacement does not restore the old connection. |
| Administrator disables access                                                                                                                  | Close with `4003` and pause. An administrator must re-enable access before the operator restarts the Host.                                                        |
| Certificate expires while connected                                                                                                            | Revoke access and close with `4003`; the Host also checks local expiry. Correct credentials before restarting; no automatic renewal or reenrollment is provided.  |

Retries allow one attempt at a time. Delays grow from 0.5–1 second to a maximum
range of 15–30 seconds, with random variation, and reset after 60 seconds
continuously ready. Peer Close removes readiness immediately; closing time does
not count toward that reset.

| Limit                   | Bound                                                                                                                                                                                                      |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Host connection attempt | Five seconds total for DNS, TCP, TLS and upgrade; progress does not reset the deadline.                                                                                                                    |
| Protocol handshake      | Initialize or reconnect within five seconds, including outbound queue wait.                                                                                                                                |
| Gateway heartbeat       | AHP ping every 20 seconds once ready. No reply within 10 seconds closes the tunnel with `1011` and the Host retries. A malformed reply is a protocol failure (`1002`).                                     |
| Host heartbeat          | Leave ready state within 30 seconds without a valid root AHP ping; terminate the stale connection by 32 seconds. Other traffic does not extend this.                                                       |
| Gateway admission       | 8 KiB headers, 64 concurrent verifications, five-second authentication deadline.                                                                                                                           |
| Gateway connections     | 256 live or initializing tunnels, one current tunnel per identity. A valid replacement can proceed at capacity; unrelated identities are not evicted. At most 64 replaced sockets may be closing.          |
| Per-connection traffic  | 1 MiB per message, 100 received messages per second (see receive windows below), 4 MiB queued plus socket-buffered output. Excess or malformed traffic closes the connection.                              |
| Outbound pacing         | Both peers send at most 80 ordinary messages and 90 total messages per sliding second, at least 10 ms apart, without burst credit. RPCs, replies, actions, notifications and cleanup share this scheduler. |
| Outbound queue          | At most 256 unsent messages; two entries and 4 KiB reserved for heartbeat. Overflow closes rather than silently dropping actions. Closing invalidates queued work.                                         |
| Gateway requests        | Four outstanding requests, one reserved for heartbeat. Other RPCs have ten-second deadlines including queue wait; catalogue pages are serialized.                                                          |
| Close and shutdown      | Two-second close grace, then forced closure. SIGINT or SIGTERM stops retries and releases resources within five seconds under normal local filesystem conditions.                                          |

For receive-rate accounting, the gateway counts messages over a sliding second.
The Host resets its receive counter when a message arrives at least one second
after the current window began. Messages on opposite sides of a Host reset can
therefore exceed 100 in a sliding second. Both peers retain the sliding-second
outbound pacing limits above.

Connection loss, replacement, disable and gateway shutdown do not cancel or
restart work already owned locally by the Host. This is not a promise of recovery
after a Host crash or support for real runtime drivers. See
[local verification](local-development.md#verify-agent-tunnels) for the
limits of continuity fixtures.

## Check a local denial without credentials

As the local administrator, use an isolated development machine with no external
inbound access: the gateway binds to `0.0.0.0:8080`. You need Node 24, an already
built gateway containing this boundary, and a free port 8080. Run from the
repository root. These values are fictional; the audience is a fixed synthetic
value of 64 `a` characters.

In one terminal, start diskless serving with all four settings:

```sh
GATEWAY_ADMIN_HOST=console.example.test \
GATEWAY_ACCESS_ISSUER=https://fictional-team.cloudflareaccess.com \
GATEWAY_ACCESS_AUD=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa \
GATEWAY_ADMIN_EMAIL=operator@example.test \
pnpm --filter '@agent-gateway/gateway' run start
```

In another terminal, send only this local request, without an assertion:

```sh
curl -q --noproxy '*' --max-time 5 --include \
  --header 'Host: console.example.test' \
  http://127.0.0.1:8080/api/admin/status
```

Expect HTTP `403`, `Cache-Control: no-store` and an empty body, with no redirect
or authentication challenge. Missing assertions are rejected before key retrieval,
so this check needs no external service. The numeric loopback URL avoids DNS;
`-q` ignores curl configuration and `--noproxy '*'` bypasses proxies. Stop the
gateway with Ctrl+C. This checks only a local denial, not external Access policy.

## Offline gateway commands

Gateway `--help`, malformed argument handling and `storage init/status` dispatch
before administrative configuration is read. They do not listen or retrieve
signing keys, even with partial or invalid administrative settings. Help and
argument rejection do not open storage; storage commands retain their existing
[storage behavior and results](#process-storage-commands).

For example, with the same built gateway, this deliberately empty setting does
not prevent offline help:

```sh
GATEWAY_ADMIN_HOST= pnpm --filter '@agent-gateway/gateway' run start --help
```

The application prints gateway usage and exits `0`. It does not report an
administrative configuration error. Pnpm may add its own script output.

## Process storage commands

Run commands from the repository root with Node 24 and built applications.
Each entrypoint fixes its role; there is no role override. Use a distinct
protected directory for each role. Set `state_parent` to an existing protected
parent as described in [local store setup](local-development.md#initialize-separate-local-stores).

```sh
state_parent=/home/example/private-process-state
pnpm --filter '@agent-gateway/gateway' run start storage init --state-dir "$state_parent/gateway"
pnpm --filter '@agent-gateway/gateway' run start storage status --state-dir "$state_parent/gateway"
pnpm --filter '@agent-gateway/agent-host' run start storage init --state-dir "$state_parent/agent-host"
pnpm --filter '@agent-gateway/agent-host' run start storage status --state-dir "$state_parent/agent-host"
pnpm --filter '@agent-gateway/telegram' run start storage init --state-dir "$state_parent/telegram"
pnpm --filter '@agent-gateway/telegram' run start storage status --state-dir "$state_parent/telegram"
```

`init` exclusively creates a missing store. On an existing valid same-role store,
it validates writable use and commits a metadata update without resetting identity
or schema. `status` never creates missing state and leaves original database and
sidecar files unchanged. Both commands are offline and require no credentials.
Gateway v3 storage contains the registry, issuer and bounded agent nonce replay
state; Agent Host v2 contains a private identity. Telegram remains v1. There
are no conversation records, generic SQL/KV commands or browser database access.

The gateway uses storage only when explicitly configured after initialization:

```sh
pnpm --filter '@agent-gateway/gateway' run start --state-dir "$state_parent/gateway"
```

It opens the existing writable store before listening on port 8080. Without
`--state-dir`, serving remains diskless. Gateway help, Agent Host and Telegram
default/help commands, and their explicit `check --gateway <origin>` commands
remain storage-free. Configured gateway startup and cleanup failures exit `1`;
storage failure prints `gateway: storage unavailable`, a bind failure prints
`gateway: listener unavailable`, and cleanup failure prints
`gateway: storage cleanup failed`.

### Storage command results

These are application outputs; pnpm may add script output and Node may emit a
SQLite experimental warning. `<role>` is `gateway`, `agent-host` or `telegram`.

| Result                                                                                               | Output                                                                                        | Exit |
| ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ---- |
| Init committed and closed                                                                            | `<role>: storage initialized` on stdout                                                       | `0`  |
| Status validated                                                                                     | One JSON line on stdout, shown below                                                          | `0`  |
| Init: missing parent directory                                                                       | `<role>: storage missing` on stderr                                                           | `1`  |
| Status: missing directory or database, with no orphan sidecars                                       | `<role>: storage missing` on stderr                                                           | `1`  |
| Unsafe, busy, incompatible, corrupt or otherwise inaccessible storage; write, flush or close failure | `<role>: storage unavailable` on stderr                                                       | `1`  |
| Invalid storage arguments                                                                            | `Invalid arguments. Usage: storage <init\|status> --state-dir <absolute-directory>` on stderr | `1`  |

Before enrollment, successful gateway status prints this JSON line followed by
a newline:

```text
{"role":"gateway","schemaVersion":1,"journalMode":"wal","validation":"valid"}
```

Once the gateway registry is initialized, gateway reports `schemaVersion:3`;
Agent Host identity initialization reports `schemaVersion:2`. An existing
gateway v2 registry store remains v2 under `storage status` until its first
configured writable open migrates it atomically to v3. Telegram continues to
report `schemaVersion:1`.
The channel configuration adds gateway v4 on a configured writable open;
offline status remains read-only. See [migration and recovery](channel-access.md#configure-separate-roles).
Identity and generation are not exposed. Status does not prove successful writes,
future writable durability or absence of conflicting locks on the original.
It needs a writable state directory and free scratch space to inspect a private
copy of the database and WAL; that copy is removed afterward.

Missing, duplicate, unknown or extra arguments are rejected. Use the exact
`--state-dir <directory>` form, not `--state-dir=<directory>`. Malformed path
syntax is rejected before storage access. Storage errors reveal no paths or
database internals and do not automatically repair rejected files. Writes use
zero busy timeout, with no retry or fallback location. See
[recovery](local-development.md#recover-after-a-storage-failure) before retrying
after a failure or missing acknowledgement.

### Storage location requirements

- Use a canonical absolute `stateDir` of at most **466 UTF-8 bytes**, leaving
  room for generated SQLite and inspection paths. Empty or relative paths,
  `/`, trailing or repeated slashes, `.`/`..` components, control characters,
  memory/URI forms and temporary pseudo-locations are rejected. Use persistent
  local storage, not a disposable temporary directory.
- The state directory must belong to the effective user with mode `0700`.
  `state.sqlite` and any `-wal`, `-shm` or `-journal` sidecars must be regular,
  singly linked files owned by that user with mode `0600`. Symlink components,
  hardlinks and unsafe existing permissions are rejected rather than repaired.
- All ancestors, including the parent, must be trusted: owned by the effective
  user or root, without group/other write access, except for root-owned sticky
  directories. Ancestors must be traversable. New initialization needs an
  existing readable parent for directory flushing, and parent write access when
  creating the state directory. Existing stores can be reopened beneath a
  trusted traversable parent without parent read/write access.
- Use Linux with readable `/proc/locks` and the same host and lock visibility
  as all store users. Stop every reader and writer before inspection or
  reopening, and keep them stopped throughout. Lock checks cannot exclude later
  activity or users outside that visibility.
- The logical metadata database limit is **8 MiB**, including database pages
  committed only in WAL. This is not a WAL file size limit: WAL history can be
  larger; there is no fixed WAL size cap. The state filesystem must report
  user-available space (`bavail`) of at least
  four times the database-plus-WAL size (each rounded to a filesystem block),
  plus **64 MiB**. Inspection checks this before allocating scratch space.
  Initialization checks it before exclusive database creation, when absent
  database and WAL files count as zero. Every writable open checks it again
  after committing its metadata update and flushing the state directory,
  using the actual current database and WAL sizes. Thus **64 MiB** alone is
  not enough to complete initialization. A late failure returns no writable
  handle or success, but the committed generation remains for reconciliation
  after restoring space. This leaves headroom for rebuilt SHM and working data;
  each check is point-in-time, not a reservation or a guarantee of later
  inspection or writes. It does not enforce quotas or prevent concurrent disk
  use. Allow additional space for recovery copies.
- Inspection assumes an uncompressed local filesystem reporting physical file
  allocation in 512-byte `st_blocks` units. A WAL whose logical length exceeds
  twice its allocated bytes plus **64 KiB** is rejected before copying. SQLite
  normally writes WAL sequentially; sparse or compressed copies may fail this
  conservative check and require separate recovery work. Never delete or
  truncate WAL to bypass it.
- The inspection copy child has a **five-second** deadline, after which it is
  killed with SIGKILL and reaped before scratch cleanup. Slow storage or very
  large WAL history can therefore fail inspection despite sufficient space.
  This is a copy deadline, not an end-to-end command deadline; filesystem calls
  and SQLite validation still depend on a responsive local filesystem.
