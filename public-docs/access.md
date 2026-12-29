# Access and privacy

## Gateway administrative access

If you administer the gateway, you must supply all four
[administrative settings](reference.md#administrative-settings) to enable
administrative access. The gateway checks permission separately for each
administrative request. This page explains those checks and the responses you
receive when access is denied.

For the protected page, follow the
[protected gateway status walkthrough](local-development.md#protected-gateway-status)
to compare the revision and storage mode and retry a failed status refresh.

Gateway Admin's [standalone entry](local-development.md#standalone-admin-entry)
is a separate local development page with no administrative privileges. It needs
no credentials and makes no gateway requests. The conversation rules below
describe future chat behavior; they do not grant administrative HTTP access.

The [channel and chat access workflow](channel-access.md) uses a separate
adapter Host and bearer. Its management routes require this same human
administrative boundary; an adapter bearer cannot open the protected page.

### External prerequisites

You need a private origin and one self-hosted Cloudflare Access application
covering the entire administrative hostname, with a sole Allow policy for one
exact email. These are external prerequisites, not verified by the gateway.
The gateway independently verifies each signed identity statement, called an
assertion; forwarded identity alone is insufficient. Assertions use the JSON Web
Token (JWT) format.

Exact `GET /healthz` and `GET /revision` remain public at the gateway. A
whole-hostname Access policy can gate those same requests at the edge, so an
edge denial does not describe the gateway's probe behavior.

Cloudflare documents [application tokens](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/application-token/)
and [JWT validation](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/).
The gateway's required claims and supported configuration profile are specified
below and in the settings reference.

### Exact routes and denials

Routing compares the method and raw request target exactly, before checking
administrative headers or retrieving signing keys.

| Request reaching the handler                                                                              | Behavior                                                                   |
| --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `GET /healthz`                                                                                            | Public `200`, body exactly `ok`.                                           |
| `GET /revision`                                                                                           | Public `200`, body is the baked lowercase 40-character revision.           |
| `GET /`, `GET /assets/admin.css`, `GET /assets/admin.js`, `GET /assets/gate.svg`, `GET /api/admin/status` | Enter the administrative boundary when enabled; empty `404` when disabled. |
| Registry and agent requests                                                                               | Use the separate rules below when configured.                              |
| Any other method or raw target                                                                            | Empty `404`, without authorization or key retrieval.                       |

When registry storage and the agent origin are configured, five exact
[registry admin routes](reference.md#registry-administration-api) enter the
same human assertion boundary. Exact `POST /api/agent/register` is available
under the configured agent Host with a one-use token and no human assertion.
The `GET /api/agent/tunnel` upgrade and `POST /api/agent/events` require an
[enrolled agent's signature](reference.md#signed-agent-request-contract), not
an administrator's assertion. Without registry configuration, none of these
registry or agent routes grant access.

There is no implicit `HEAD`, `OPTIONS` preflight, redirect, path normalization or
fallback. Queries (even a bare `?`), trailing slashes, case changes, encoded paths,
traversal, absolute-form targets, unknown assets and unknown API paths do not
match.

For each enabled administrative route, header names are counted
case-insensitively in the raw headers, before joining values:

- Exactly one `Host` must equal `GATEWAY_ADMIN_HOST`, including case and without
  a port. A missing, duplicate, comma-combined or mismatched Host gives an empty
  `404` without key retrieval.
- With the correct Host, exactly one `Cf-Access-Jwt-Assertion` is required.
  Missing, duplicate, comma-combined or locally malformed assertions give an
  empty `403` without key retrieval.
- Signature, identity, time, key-service, deadline or verification-capacity
  failures give an empty `403`. Otherwise well-formed assertions can require
  signing-key retrieval before their signature or claims are rejected.

These denials send neither a login redirect nor an authentication challenge.
Cookies, forwarded headers, separate email headers, and service, agent or channel
credentials cannot substitute for the signed human assertion.

The handler sets `Cache-Control: no-store` on the five exact GET administrative
routes and enabled registry routes, including wrong-Host `404` and assertion
`403` responses. It does not add that header to probes or unknown methods/targets.
Node can reject malformed HTTP before the handler, including missing Host or
oversized headers. Such parser failures disclose no administrative data, but
need not use the handler's status codes or `no-store` header.

### Required human assertion

Every eligible request requires a trusted RS256 signature. The compact JWT must
be at most 16 KiB, with three nonempty canonical, unpadded base64url segments.
Its protected header must contain `alg: RS256` and a key ID (`kid`), a nonblank
string of at most 128 characters identifying the signing key. Any `crit` field
is rejected; `b64`, if present, must be `true`. Token-supplied key locations do
not control retrieval.

The signed claims must meet all these requirements:

- `iss` exactly equal to the configured issuer.
- `aud` equal to the configured audience string, or a nonempty array of strings
  containing that exact audience.
- `type` equal to `app`, a nonblank string `sub`, and `email` exactly equal to the
  configured administrator email, preserving case.
- No `common_name` claim. Service assertions, including those without a human
  email, cannot qualify.
- Finite integer `exp`, `nbf` and `iat` values, expressed as seconds since the
  Unix epoch. With zero clock tolerance, all of `iat <= now`, `nbf <= now < exp`,
  `iat <= exp` and `nbf < exp` must hold.

Time is checked using current wall time after asynchronous verification and
again immediately before responding. An assertion that expires while verification
is pending is denied. Authorization decisions are never cached across requests.

### Signing-key cache and access delays

Keys come only from an HTTPS GET to the configured issuer followed by
`/cdn-cgi/access/certs`, with TLS validation, no request credentials and no
redirects. The response must be HTTP `200` and a JSON object containing 1–16
RSA signing keys with unique key IDs, RS256 support and moduli of at least 2048
bits. Malformed or ambiguous sets, private material and incompatible keys are
rejected as a whole.

One validated key set is shared by the process for five minutes from successful
validation, measured with a monotonic clock. Concurrent refresh requests share
one fetch. An absent or expired cache, or an unknown `kid`, can trigger a refresh:
at most one per request and one attempt per 30 seconds from attempt start,
including failed attempts. There is no queued retry. A failed refresh never
extends freshness or permits stale keys; a still-fresh known key remains usable
after an unrelated unknown-key refresh fails.

A successful refresh replaces the entire set. Removed keys, or keys replaced
under the same `kid`, invalidate pending verification using the old material;
unchanged keys remain usable. A bad signature for a fresh known `kid` does not
trigger refresh. If a replacement reuses that ID, assertions signed with the new
key can be denied until cache expiry or another eligible refresh discovers it.
The 30-second cooldown can also delay discovery of a new ID.

Revocation is not instantaneous. The gateway does not consult an external session
or policy revocation service on each request. An already issued assertion can
remain eligible until its expiry while its signing key is trusted. Key removal
is learned on refresh; cached material can remain trusted for the rest of its
five-minute freshness window. That window is not a five-minute guarantee for
session or policy revocation.

Key retrieval has a three-second deadline covering DNS, connection, headers,
the complete body, parsing and validation, with a streamed 64 KiB body limit.
Total verification has a four-second deadline, including shared-fetch waits and
key/signature work. At most 64 verifications can be active; excess requests are
denied without fetching. Disconnecting cancels that request's wait; shutdown
cancels shared retrieval and all waiters.

### Registry and private state

The agent origin is separate from the admin Host. Protect the admin hostname
with the human Access policy; the native registration endpoint uses a one-use
invitation instead. A correct `Host` is required on both surfaces. Registry
mutations also require exactly one `Origin` equal to the admin HTTPS origin and
JSON content; browser cookies or forwarded identity do not replace the human
assertion. Never put an invitation token in an admin request, a log, or a
browser storage area.

The protected admin page displays an issued invitation once and clears it on
refresh, navigation, hiding or failure. Registry reads return link IDs and
expiry times, never tokens or token digests. The gateway store contains the
enrollment issuer private key, invitation verifiers and agent certificate
records. The Agent Host store contains its private key and pending or enrolled
identity. Keep both stores and coherent backups private; access to either can
expose enrollment authority or an agent identity. The URL fragment holds the
invitation token for transfer to the native host; the browser is not the
enrollment client.

### Agent request authority

An enrolled agent's signed request uses its own certificate and private key,
separate from the administrator's human assertion and the one-use enrollment
link. An access proxy may require additional
[origin-bound proxy headers](reference.md#agent-host-proxy-header-configuration),
but those headers alone do not grant agent access. The gateway verification
code derives the agent ID from the registered certificate, checks the current
disabled flag and rejects repeated nonces. The
[signed request contract](reference.md#signed-agent-request-contract) describes
the exact proof. Tunnels also require a valid WebSocket handshake
and protocol initialization; authentication alone does not confirm readiness or
event delivery.

### Disable and restore tunnel access

As administrator, select **Disable** to revoke an agent's current connection and prevent new connections.
Once the change is saved, access ends even if the response is lost. Select
**Refresh registry** to check the saved flag before repeating the action.
A failed save does not revoke the current connection.

Disable closes the tunnel with code `4003`, forcibly within two seconds.
It immediately discards gateway observation recovery authority and invalidates
old observation handles. It does not delete the identity or cancel work already
owned locally by the Host. This does not imply runtime drivers or recovery after a Host process
crash; those features remain unavailable.

To restore access, select **Re-enable**, confirm the saved flag, then have the
operator stop and restart the intended [Host tunnel](guides.md#open-an-agent-tunnel).
Re-enable permits a fresh connection with the same valid identity; it does
not revive the old connection or old observation handles, or require a new invitation.

Certificate expiry also revokes a live tunnel with `4003`. The Host also
pauses even if it misses the close message. Re-enabling or restarting cannot make
an expired certificate valid. There is no automatic renewal or reenrollment;
do not delete the saved identity as a troubleshooting shortcut.

## Internal session observations

Session and chat observations are scoped to the verified agent registration;
identical resource URIs from different agents do not share state. Transport loss
makes cached state stale. Disable, expiry, changed credential eligibility and
gateway shutdown discard recovery authority. Cached state does not grant access
to conversations or permission to answer pending requests.

There is no remote session API or conversation UI in this implementation.
Internal history, observation and continuation eligibility are separate facts;
a successful subscription grants no execution or approval authority. Observation
payloads may include partial responses and pending questions, so keep local test
reports private. Lifecycle logs omit peer payloads and pending-input content.
See [recovery and coverage](reference.md#observation-recovery-and-coverage).

## Who can see my conversations?

Under the planned access rules, everyone who can use an agent can see
its conversation history and respond to its pending requests. The gateway
administrator can also see all conversations.

For example, suppose you use a coding agent in a private chat and a
different agent in a study group. The group can see what you ask the study
agent. It can't see your coding conversations unless the administrator
also gives the group access to the coding agent.

## Does a new topic change who has access?

Under the planned chat rules, no. Every topic in a group has the same agents as
the group. To keep your conversations separate from the group's, ask your
administrator for an agent that only your private chat can use.
