# technical/channel-registration Specification

## Purpose

Define the gateway-owned channel registry and adapter credential boundary that implements `business/channel-registration` without accepting provider identities or secrets.

## Requirements

### Requirement: Explicit separate channel origin

Adapter checks SHALL be enabled only with `GATEWAY_CHANNEL_HOST` set to a canonical lowercase DNS name without port, distinct from the administrative Host and configured agent origin, together with complete administration and writable gateway v4 storage. The external channel origin SHALL use HTTPS. Absent configuration SHALL leave the adapter route at 404; invalid explicit configuration SHALL fail before listen without opening storage.

#### Scenario: Origin is absent or invalid

- **WHEN** the setting is absent, malformed, equal to another gateway Host or lacks required administration or storage
- **THEN** absence leaves existing serving behavior intact, while invalid explicit configuration prevents startup without exposing configured values

#### Scenario: Raw Host mismatch

- **WHEN** a request presents a mismatched, repeated or forwarded substitute Host
- **THEN** it gains no adapter authority

### Requirement: Exact protected channel operations

Only the exact administrative operations listed here SHALL manage channels and chats, under the existing Access and same-origin mutation checks of `technical/administrative-access`. Unknown raw targets and methods SHALL remain empty 404 before key retrieval.

#### Scenario: Named operations

- **WHEN** the channel Host, administration and writable gateway storage are configured
- **THEN** `GET /api/admin/channels`, `POST /api/admin/channels/create`, `POST /api/admin/channels/state`, `POST /api/admin/channels/credential/rotate`, `POST /api/admin/chats/create` and `POST /api/admin/chats/page` are the only new channel registration routes
- **AND** every POST requires a current Access assertion and exact `Origin: https://<admin-host>`; all responses use no-store

#### Scenario: Exact administrative bodies

- **WHEN** a named operation receives JSON
- **THEN** create accepts `{id,enabled}`, state accepts `{id,enabled}`, rotate accepts `{id}`, chat create accepts `{channelId,chatId}`, and chat page accepts `{channelId,after,limit}` with `after` null or a chat ID and `limit` an integer 1–100; extra or missing fields reject the operation

#### Scenario: Unconfigured or unknown

- **WHEN** the channel Host, storage or administration is absent, or method, raw target, query, Host or required Origin differs
- **THEN** no channel state changes and unsupported routes remain empty 404 before Access key retrieval

### Requirement: Bounded registration state

Channel IDs SHALL be unique lowercase ASCII slugs of 1–64 characters matching `[a-z0-9]+(?:-[a-z0-9]+)*` in full. Chat IDs SHALL be opaque, 1–128 characters from ASCII letters, digits, dot, underscore, colon and hyphen, unique within a channel. Only channels SHALL have explicit enabled state; chat creation SHALL start with no grants.

#### Scenario: Independent identities

- **WHEN** two channels contain the same chat ID
- **THEN** their rows and grants remain isolated by channel ID

#### Scenario: Opaque alias only

- **WHEN** a chat is registered
- **THEN** its ID is a gateway alias that the adapter resolves to a provider chat outside the gateway; request bodies and persisted rows contain no provider chat or sender identifier

#### Scenario: Capacity and invalid input

- **WHEN** creation would exceed 32 channels, 4,096 top-level chats, 64 KiB of input JSON, the 8 MiB gateway database cap, or the identifier grammar
- **THEN** the complete request is rejected without changing existing state

### Requirement: One active opaque bearer per channel

Rotation SHALL create a cryptographically random 32-byte bearer encoded as canonical unpadded base64url, persist only its SHA-256 verifier, and atomically replace the prior verifier. Only the successful rotation response SHALL contain the bearer; listings SHALL never contain it.

#### Scenario: Initial assignment

- **WHEN** a newly created channel has no bearer and the administrator requests credential rotation
- **THEN** the operation assigns its first and only active bearer; an enabled channel without a bearer cannot authenticate

#### Scenario: Immediate replacement

- **WHEN** a rotation commits
- **THEN** the old bearer fails on the next adapter request, including requests that began before rotation but reach the policy check afterward

#### Scenario: Failed or uncertain rotation

- **WHEN** input validation, storage capacity, commit or response delivery fails
- **THEN** no bearer is claimed usable without a successful commit; after an uncertain outcome the administrator can rotate again, and a lost one-time secret cannot be recovered from storage

### Requirement: Authenticated adapter boundary

Only exact `POST /api/channel/access/check` on the channel request origin SHALL accept one raw `Authorization: Bearer <token>` header. Identity SHALL be derived solely from the current verifier on every request; body channel IDs, provider IDs, Access assertions, agent credentials and forwarded headers SHALL confer no adapter authority.

#### Scenario: Current bearer

- **WHEN** an enabled channel presents its current bearer on the exact route with a valid bounded request
- **THEN** the gateway identifies that channel before evaluating `technical/destination-access`

#### Scenario: Invalid bearer or route

- **WHEN** the bearer is absent, repeated, malformed, rotated, unknown or belongs to a disabled channel, or the raw Host or route differs
- **THEN** no policy data is returned and no administration or agent route is entered

### Requirement: Bounded adapter and administrative responses

Requests SHALL use exact typed JSON with duplicate keys rejected. Adapter bodies SHALL be at most 2 KiB and administrative bodies at most 64 KiB; the adapter check SHALL finish within five seconds and admit at most 64 concurrent checks. Channel listing SHALL return at most 32 entries; chat paging SHALL use an exclusive opaque cursor and page size 1–100 with a bounded 128 KiB response.

#### Scenario: Oversize, overload or interrupted request

- **WHEN** a body, page, response, concurrency or deadline bound is exceeded, or a request disconnects
- **THEN** it fails closed with a bounded neutral result, cancels remaining work and does not commit a partial mutation

#### Scenario: Page through chats

- **WHEN** the administrator requests successive pages for one channel
- **THEN** each page contains only that channel's opaque chat IDs and current nonsecret state in ascending ASCII ID order, strictly after the cursor
- **AND** the requested limit is a maximum; return the longest prefix of complete items fitting 128 KiB of serialized UTF-8 JSON including the cursor, with `nextAfter` equal to the last returned ID whenever more items remain and null otherwise
- **AND** even with 100 maximum-length chat IDs and 64 grants per chat, successive pages advance without losing, duplicating or truncating any item or grant in an unchanged result set

### Requirement: Exact bounded response shapes

Successful channel listing SHALL return `{channels:[{id,enabled,hasCredential}]}`. Create and state SHALL return `{id,enabled,hasCredential}`; rotate SHALL return `{id,bearer}` only for that response. Chat paging SHALL return `{items:[{id,agentIds}],nextAfter}` with `nextAfter` null or the last returned ID. Chat creation SHALL return `{channelId,chatId,agentIds:[]}`. Success SHALL use 200 JSON and no-store.

#### Scenario: Successful projection

- **WHEN** an administrator lists or changes channel state and pages chats
- **THEN** responses contain only the exact fields above, in stable order, with no verifier, provider ID or earlier bearer

#### Scenario: Neutral failure status

- **WHEN** an eligible request has malformed JSON or fields, a conflicting identity or full capacity, unavailable storage, or exceeds its deadline
- **THEN** it returns respectively empty 400, 409, 503 or 503 with no-store and no partial state; unknown routes or Host return empty 404, and invalid Access remains empty 403

#### Scenario: Adapter result status

- **WHEN** an exact adapter check completes
- **THEN** it returns only 200 JSON `{allowed:true}` or `{allowed:false}`; malformed input returns empty 400, invalid bearer returns empty 401, a conflicting topic parent returns empty 409, overloaded or unavailable checks return empty 503, and raw route or Host mismatch returns empty 404
