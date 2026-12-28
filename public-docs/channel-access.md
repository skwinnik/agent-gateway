# Channels and chat access

This channel access workflow is staged and awaits storage integration and
verification. Do not rely on these controls in a running gateway until that
work is complete. It covers registration and access checks, not conversations,
event delivery or agent routing.

## Configure separate roles

An administrator configures the four [administrative settings](reference.md#administrative-settings),
an initialized writable gateway store (`--state-dir`), and
`GATEWAY_CHANNEL_HOST`. The channel host is a canonical lowercase DNS name,
such as `channel.example.test`: no scheme, port, path, trailing dot or IP
address. It must differ from the admin host and, if set, the agent host.
The external channel origin uses HTTPS. An absent channel setting leaves
channel routes unavailable; an invalid explicit setting prevents startup.

In a **channel-only** setup, omit `GATEWAY_AGENT_ORIGIN`. The protected
**Channels and chats** panel and channel checks can be configured, but agent
enrollment routes are unavailable. Chats start with no grants, so checks deny
agent access. For **agent-enabled** access, also configure the distinct
[agent enrollment origin](reference.md#agent-enrollment-origin), enroll agents,
and grant their registered IDs to chats. An adapter bearer never substitutes
for a human administrator assertion or an agent's own credentials.

Before enabling channels on an existing gateway store, stop its users and
preserve a coherent private copy of the entire directory, including SQLite
sidecars. The configured writable open migrates supported older gateway stores
to v4 atomically; offline `storage status` only inspects and does not migrate.
If startup is interrupted or fails, keep users stopped and follow
[storage recovery](local-development.md#recover-after-a-storage-failure).
The store may still be at its previous version or already at v4. Do not edit
the schema, discard sidecars or retry against an unknown state. An older build
cannot open a newer schema; rollback requires a matching whole-directory
backup and loses changes made after that backup.

## Register a channel and chat

Only the designated administrator uses the protected Gateway Admin page.
The [standalone admin entry](local-development.md#standalone-admin-entry) has
no privileged controls.

1. In **Channels and chats**, enter a synthetic gateway alias such as
   `sample-channel` in **Channel ID**, then select **Create enabled channel**.
   IDs use lowercase letters, digits and internal hyphens, up to 64 characters.
   The channel appears as **Enabled · No credential**.
2. Select **View chats**. Enter an opaque alias such as `sample-room` in
   **New chat ID**, then select **Create chat**. Chat IDs use ASCII letters,
   digits, `.`, `_`, `:` or `-`, up to 128 characters. The same alias in
   another channel is a separate chat. Keep provider chat and sender IDs
   outside the gateway; the adapter resolves aliases itself.
3. If an enrolled agent should be available there, enter its canonical UUID
   under **Agent UUID grants for sample-room (one per line)** and select
   **Save grants for sample-room**. Saving replaces the entire list; an empty
   list denies every agent. Unknown or disabled agents cannot be granted.
   Use **Load more chats** to page through additional registered chats.
4. Select **Rotate credential** to assign the channel's first bearer. The
   **New channel credential** result shows **Bearer for sample-channel** once.
   Transfer it privately to that adapter, then select **Clear bearer**.
   Listings show only **Credential set**. Reloading, hiding, leaving the page
   or a failed request clears the displayed value.

An enabled channel without a credential cannot authenticate. A successful
rotation immediately invalidates the previous bearer. If the rotation response
is lost, **Refresh channels** to inspect **Credential set**, then rotate again:
the issued value cannot be retrieved. A failed or uncertain save may have
committed; refresh the current channel or chat state before repeating it.

**Disable** stops that channel's checks without changing another channel.
Removing an agent from a chat's grant list, disabling the channel or disabling
the enrolled agent revokes that authority immediately. Later re-enabling or
regranting does not revive work authorized under the earlier grant. A topic
inherits its original top-level chat's current grants and cannot move to a
different parent. Separate chats retain separate decisions even when they
grant the same agent.

## Integrate an adapter

An adapter uses only the exact HTTPS channel origin and
`POST /api/channel/access/check`. Send one `Authorization: Bearer <channel-bearer>`
header and `Content-Type: application/json`. Substitute the privately issued
bearer locally; do not put it in a URL, log or documentation. The body is
exactly `{"destination":"sample-room","agentId":"<registered-agent-uuid>"}`.
For a topic, add `"topic":{"id":"sample-topic","parentChatId":"sample-room"}`;
`destination` must equal `parentChatId`. The first accepted topic report binds
that topic to the parent in its authenticated channel. A conflicting later
report is rejected.

`200 {"allowed":true}` means the named registered, enabled agent currently
has a grant in that channel and chat. `200 {"allowed":false}` means it does
not. Recheck current policy for each use; an earlier positive result is not
lasting authority. The check does not deliver a message or start an agent.
Malformed input returns empty `400`, an invalid or disabled bearer empty `401`,
a conflicting topic parent empty `409`, and overload or unavailable storage
empty `503`. A wrong raw Host, method or target returns empty `404`.
The body limit is 2 KiB; the check has a five-second deadline and at most 64
concurrent requests. Redirects, query variants and forwarded Host headers do
not grant access.

## Administrative API reference

The protected page uses these exact routes at the admin Host. Each request
requires a current human `Cf-Access-Jwt-Assertion`; every POST also requires
exact `Origin: https://<admin-host>` and JSON content. Success is `200` JSON
with `Cache-Control: no-store`. Unsupported routes stay at empty `404`.

| Route                                        | Exact JSON body               | Success fields                                   |
| -------------------------------------------- | ----------------------------- | ------------------------------------------------ |
| `GET /api/admin/channels`                    | None                          | `channels` with `id`, `enabled`, `hasCredential` |
| `POST /api/admin/channels/create`            | `{id,enabled}`                | `id`, `enabled`, `hasCredential`                 |
| `POST /api/admin/channels/state`             | `{id,enabled}`                | `id`, `enabled`, `hasCredential`                 |
| `POST /api/admin/channels/credential/rotate` | `{id}`                        | `id`, one-time `bearer`                          |
| `POST /api/admin/chats/create`               | `{channelId,chatId}`          | `channelId`, `chatId`, empty `agentIds`          |
| `POST /api/admin/chats/page`                 | `{channelId,after,limit}`     | `items` of `id` and `agentIds`, plus `nextAfter` |
| `POST /api/admin/chats/grants/replace`       | `{channelId,chatId,agentIds}` | `channelId`, `chatId`, `agentIds`                |

For paging, `after` is `null` or the previous `nextAfter`; `limit` is an integer
from 1 to 100. A null `nextAfter` ends the list. A grant replacement accepts
up to 64 distinct registered, enabled agent UUIDs. Bodies reject extra,
missing and duplicate fields. Invalid input returns empty `400`, a conflict or
full capacity empty `409`, unavailable storage empty `503`, and failed human
authorization empty `403`. Administrative bodies are limited to 64 KiB.
