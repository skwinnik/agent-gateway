# Design

## Context

See [proposal.md](proposal.md). The gateway already has exact administrative routes, per-request Cloudflare Access verification, a typed React registry client, gateway v3 SQLite registry and replay state, and an isolated accepted two-member package. The gateway has no channel tables or adapter operation. The Telegram application remains a separate scaffold. The lasting behavior belongs to `technical/channel-registration` and `technical/destination-access`.

## Goals / Non-Goals

**Goals:** Establish a small real adapter authentication and access boundary; make the gateway's current policy reusable by later gateway operations; keep all new data and UI within the existing registry and protected resource pattern. Preserve the existing single-writer, commit-before-success store model.

**Non-Goals:** A generic channel API, provider-specific identifiers, bot secrets, Telegram polling, sessions, bindings, subscriptions, SSE, routing queues, delivery workers, tunnels or a future dashboard. The adapter check reports current access only; it performs no command, dispatch or delivery.

## Decisions

### Separate origin and finite HTTP surface

Use optional `GATEWAY_CHANNEL_HOST` as a canonical DNS Host on the same gateway listener, distinct from the admin Host and configured agent origin. Channel serving requires complete admin configuration and an opened writable gateway v4 store. Keep admin controls on the Access-protected hostname; use one exact adapter `POST /api/channel/access/check` on the channel Host. Inspect the raw target and Host before either verifier. This matches the established finite-route design and prevents an adapter bearer from entering administration. A shared Host with path-only separation was considered, but it would weaken the existing origin partition and make edge policy harder to state.

Administrative operations are the exact routes in `technical/channel-registration` and `technical/destination-access`. The browser derives the `Origin` header; mutation code checks it after Access verification, rejects redirects and consumes bounded exact JSON. The `POST /api/admin/chats/page` read uses a body so its raw target remains exact. A free-form query API was rejected because it would expand target parsing and bypass the current exact-route precedent. Responses contain no provider identifiers. Creation reserves a channel ID but issues no bearer until explicit rotation.

### Verifier and identity

Generate 32 bytes from the operating system CSPRNG and encode canonical unpadded base64url. Store only SHA-256 and compare candidate digests in constant time over a bounded channel set. With at most 32 channels, a scan avoids embedding a channel ID in the bearer. Rotation replaces the verifier and increments the channel incarnation in one transaction. Disabled channels fail before policy evaluation. A lost successful response cannot be recovered; rotate again. The adapter never submits a trusted channel ID. The gateway does not store provider tokens, provider chat IDs or sender IDs. A long-lived signed JWT was considered, but it would complicate immediate rotation and revocation without improving this bounded registry.

### Gateway v4 data and transactional policy

Extend the gateway-only exact schema with channels, top-level chats, grants and topic mappings. Use composite channel/chat keys and foreign keys for same-channel parentage. Each channel has enabled state, nullable bearer verifier and a monotonic incarnation. Each grant has a non-reused incarnation; replacing even an identical list creates new incarnations for that chat. Add an agent eligibility incarnation incremented on the existing disable/re-enable operation. Persist topic `(channel, topic)` to one immutable parent. No delete/reparent operation is exposed in this step. This makes later stale reports conflicts rather than implicit new grants.

The policy module owns typed synchronous transaction operations and returns an immutable internal scope containing channel, top-level chat, optional topic, agent and the three incarnations. Its `isCurrent(scope)` operation re-reads current enabled channel, registered chat, enabled agent, grant and topic mapping inside the policy boundary. No HTTP body can supply a scope. Later consumers must call `isCurrent` immediately before emitting, dispatching, claiming or resolving work; a false result makes that work obsolete. This contract does not create those later systems. Revoking or replacing a grant, disabling or rotating a channel, or disabling an agent invalidates old scopes. Regrant creates new incarnations, so old scopes remain invalid. A global policy generation was considered but would incorrectly invalidate unrelated chats; pair-level incarnations preserve isolation.

For topics, the first check with a valid current grant inserts the mapping and decides access in one transaction. Later checks require the same authenticated channel and parent. A denied or stale report cannot create a mapping. The adapter supplies opaque destination and topic references only. The gateway does not infer a provider identity from them and cannot let the adapter administer the allowlist.

### Migration and bounded storage

Preserve gateway v1-to-v2 registry initialization and v2-to-v3 replay migration. A configured channel-capable gateway initializes those dependencies before v3-to-v4 migration; all changes commit in the existing protected transaction model. Validate the exact v4 schema and rows during preflight before writable use, preserve v1–v3 inspection, and reject v4 for Agent Host or Telegram. Keep the 8 MiB database cap and existing 100-link, 1,000-agent and 10,000-nonce limits. The new ceilings are 32 channels, 4,096 chats, 65,536 grants, 64 grants per chat and 16,384 topics; the byte limit can reject insertion before a count ceiling. Return bounded neutral capacity failures without partial writes. Page chats in stable ID order, at most 100 per response, and keep browser projections under 128 KiB. Bulk snapshot of all chats was considered but would exceed the existing response budget and obscure isolation testing.

The channel Host opts into both channel management and adapter checks. Without it, neither channel surface is enabled, even on a previously migrated store. Channel setup can initialize the underlying registry and issuer without enabling agent routes: only the separate agent origin enables enrollment and signed attempts. Keep existing enrollment-only startup behavior. Advertise the channel panel independently with `data-channels="enabled"` on the protected HTML root. Chat pages stop at a complete item boundary before the UTF-8 byte limit, including the cursor; clients follow `nextAfter` even after a short page.

### Protected UI and evidence

Extend `packages/admin-ui` protected React entry with a channel panel and separate typed client/lifecycle, using the existing shared resource build consumed by the gateway. Render channel state and chat pages; provide create, enable/disable, rotate and allowlist replacement controls. Show a newly issued bearer only in the rotation result and clear it on hide, navigation, reload, failure, supersession and unmount. The standalone `apps/gateway-admin` scaffold stays nonprivileged. Use synthetic browser fixtures to exercise keyboard interaction, focus, visibility/history return, racing responses and inaccessible state. Source tests and actual accepted-package tests exercise the real policy boundary, HTTP origins, migration, crash/reopen behavior and preservation of probes, enrollment and signed attempts. Public reader documentation is an implementation task using `write-public-docs`, verified against working behavior before merge.

## Risks / Trade-offs

- **A response lost after credential rotation leaves no retrievable secret** → Treat the operation as uncertain, inspect only nonsecret state and rotate again.
- **A late adapter topic report races with revocation** → Bind and authorize in one synchronous transaction; recheck current policy after asynchronous work and deny stale reports.
- **A future consumer might retain a positive decision** → Expose one typed `isCurrent(scope)` contract and test old scopes after revoke/regrant at the real policy boundary; downstream feature work must use it.
- **Count ceilings can exceed the byte budget** → Enforce both before commit and paginate projections; capacity is an upper bound, not a reservation.
- **Schema migration can be interrupted** → Keep role-aware preflight, one atomic migration and reopen tests at every old gateway version, with no silent fallback.

## Migration Plan

Pre-merge acceptance uses disposable stores and a copied valid gateway v3 fixture. On configured startup, validate the original role/version, apply any existing gateway registry/replay migrations needed, then commit v3-to-v4 before exposing channel routes or listening. Status remains a non-mutating inspection of supported versions. A failed or interrupted migration is reopened and validated as complete old or new schema; never repair or overwrite it in place. Restoring an older release after a v4 commit requires a coherent pre-upgrade backup because v4 is intentionally unsupported by older binaries.
