# Design

## Context

See [proposal.md](proposal.md) for motivation. `agent-ingress.ts` already checks the exact request boundary, verifies signatures, rechecks registration and commits nonce admission, but discards the identity and returns 501. `serving.ts` tracks upgrade sockets and `lifecycle.ts` stops them. `registry-http.ts` commits disable without notifying live connections. Host `index.ts` dispatches an offline identity check for `start`; `signed-request.ts` prepares signed HTTP requests and currently generates WebSocket handshake fields itself.

The lasting constraints live in `technical/agent-tunnels` and the authentication, proxy-header, registry and packaging deltas. Existing architecture examples describe eventual `start` connectivity and session discovery; this milestone deliberately introduces an explicit `tunnel` command and stops after root initialization. Public documentation must make that distinction clear.

## Goals / Non-Goals

**Goals:** Separate process ownership from connection ownership; make signed reverse WSS and minimal standard AHP interoperable; make replacement, disable and termination deterministic; prove these properties through real transports and isolated artifacts.

**Non-Goals:** No runtime driver, execution API, session index, catalogue tracking, operational capability negotiation, session replay/recovery, event acceptance/outbox, routing, command dispatch, delivery, SSE or new administration UI. Root snapshot validation is handshake validation, not ledger 09 session recovery. A test worker proves ownership only, not runtime integration.

## Decisions

### Explicit command and ownership

Add `tunnel --state-dir <absolute-directory>` to the actual Host CLI. Reject malformed arguments and unavailable identity locally before dialing. Keep `start`, help, diagnostics and storage behavior unchanged. Reuse existing proxy configuration loading. The Host lifecycle owns the connector and any independently supplied execution owner; each socket owns only its AHP handler and timers. An internal typed test seam supplies the execution fixture, with no production CLI flag, environment switch or remote operation to launch it. Changing `start` would silently introduce network access and a persistent process for existing callers.

### Transport dependency and package boundaries

Use the established [ws client/server library](https://github.com/websockets/ws), pinned to an exact release eligible under the existing 24-hour minimum release age at implementation time. Use `noServer` upgrades only after authentication, disable compression on both ends, and exclude optional native accelerators from installation and bundled resolution. Add application devDependencies and matching types, bundle all runtime JavaScript, embed notices, and update exact expected metadata deliberately. Keep `jose` 6.3.1 and exactly the existing three workspace devDependencies. Keep protocol modules local to each application; independent fixtures do not import either implementation. Native WebSocket alone lacks the required server-upgrade and custom-header combination; handwritten framing would enlarge the protocol surface.

### Authentication to publication of a live connection

Return a typed admission result containing the verified registry ID and credential fingerprint instead of an HTTP status on success. Never derive identity from AHP or client-supplied ID. Preserve the existing synchronous transaction for current registration and durable nonce admission. Before `handleUpgrade` and installing the tunnel, recheck current credential eligibility and stopping state with no asynchronous gap between the final check and installation. Failed or cancelled authentication cannot replace a live connection. A committed nonce remains spent even if the upgrade subsequently fails.

The live map holds a generation per identity and separate authenticated/initializing/ready phases. A new accepted authenticated socket replaces the previous socket immediately; AHP readiness follows only after validated initialization. Revoke the old generation's authority before closing it. Every callback checks generation equality; stale close, timeout or result callbacks cannot delete or mutate the replacement. Failed initialization removes only its own generation. There is no durable connection-state table.

Invoke a synchronous live-revocation hook immediately after a successful disable transaction returns, before any response/current-request checks. Thus a lost admin response or expired assertion after commit cannot skip closure. Failed transactions do not revoke. Pending authentication rechecks durable disabled state before installation. Re-enable permits a fresh attempt and never revives a socket. Keep socket I/O out of transaction callbacks.

### Signed WSS and header ownership

Derive WSS solely from the saved canonical HTTPS origin on port 443 and exact `/api/agent/tunnel` path. Sign its HTTPS upgrade components with existing proof preparation on every attempt, including reconnects. `ws` owns its generated `Connection`, `Upgrade` and `Sec-WebSocket-*` fields; refactor the internal preparer/adapter boundary so it supplies only signed and scoped proxy fields, while validation checks the final complete header budget. No duplicate or competing handshake values are permitted. Preserve TLS certificate and hostname verification, exact Host, no forwarded authority and no redirects. Scoped proxy headers apply to the equivalent HTTPS handshake origin only and never enter frames, diagnostics or redirected requests.

### Minimal AHP contract

The reviewed baseline is `microsoft/agent-host-protocol` commit `47e5e83367002182b13cbd5acb6587790edda77a` for wire version `0.3.0`: [lifecycle](https://github.com/microsoft/agent-host-protocol/blob/47e5e83367002182b13cbd5acb6587790edda77a/docs/specification/lifecycle.md), [common commands](https://github.com/microsoft/agent-host-protocol/blob/47e5e83367002182b13cbd5acb6587790edda77a/types/common/commands.ts), and [root state](https://github.com/microsoft/agent-host-protocol/blob/47e5e83367002182b13cbd5acb6587790edda77a/types/channels-root/state.ts). These immutable sources govern compatibility fixtures; mutable reference pages below are explanatory only. Fixtures record that revision and cover required initialization fields and nonempty `AgentInfo` descriptors (`provider`, `displayName`, `description` strings and `models` array, with model entries checked against the pinned types), plus optional metadata and missing/wrong-type negatives.

The [upstream lifecycle](https://microsoft.github.io/agent-host-protocol/specification/lifecycle.html) specifies the offered `0.3.0` version and correlated initialization. Send JSON-RPC `initialize` with a request ID and params containing `channel: "ahp-root://"`, `protocolVersions: ["0.3.0"]`, a nonempty per-connection `clientId`, and `initialSubscriptions: ["ahp-root://"]`. Validate the matching result, selected offered version and finite nonnegative safe-integer `serverSeq`. Require one root snapshot with `resource`, checked root `state` and a valid `fromSeq` no greater than `serverSeq`. The minimal Host returns `serverSeq: 0`, `snapshots: [{ resource: "ahp-root://", state: { agents: [] }, fromSeq: 0 }]` and `protocolVersion: "0.3.0"`. An empty backend catalogue is valid; the enrolled identity is not a fabricated backend.

The [root reference](https://microsoft.github.io/agent-host-protocol/reference/root.html) requires `agents`; nonempty native catalogues must validate their standard backend descriptors without indexing sessions. Preserve forward-compatible optional metadata rather than requiring exact object equality. Unsupported offers receive `-32005` with `data.supportedVersions`; do not invent a private handshake or a capabilities object as readiness proof.

The [common reference](https://microsoft.github.io/agent-host-protocol/reference/common.html#ping) defines `ping` params with the root channel and a `null` success result. Implement it even before initialization or without subscriptions. WebSocket control ping/pong is distinct and cannot substitute for this AHP request. The gateway normally initializes first and sends one correlated AHP ping every 20 seconds once ready, with a 10-second response deadline. Every replacement uses fresh initialization; do not send AHP `reconnect` or retain session replay state.

The [transport specification](https://microsoft.github.io/agent-host-protocol/specification/transport.html) describes ordered complete JSON-RPC text messages and commonly co-located WebSocket/AHP server roles. Our explicit reverse-transport profile reverses only those transport roles: gateway accepts WSS and initiates AHP; agent dials WSS and responds to AHP. Use one JSON-RPC object per text message, no batches or binary application messages. Unsupported requests receive standard method-not-found errors; malformed JSON/envelopes cannot establish readiness. Unknown optional notifications may be ignored within rate/size bounds. No later operations are dispatched.

### Finite resources and failure states

Use these initial fixed limits, with injected clocks for fast unit tests and real deadlines in process acceptance:

| Resource                      | Bound and action                                                                                                                                                      |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Upgrade admission             | 8 KiB headers, 64 concurrent verifications, five-second total authentication deadline; upgrade overload returns retryable HTTP 503                                    |
| Live and initializing sockets | 256 total, one current generation per agent; replacement at capacity is allowed only after releasing its old slot                                                     |
| Replaced closing sockets      | 64 globally; terminate excess retired sockets immediately                                                                                                             |
| Host dial                     | Five seconds total from attempt start through DNS, TCP, TLS and HTTP upgrade; abort unanswered work and retry                                                         |
| Initialization                | Five seconds after upgrade on both peers; close on timeout or invalid result                                                                                          |
| Input                         | 64 KiB per complete message, 100 messages per second per connection; close on excess, binary input or malformed envelopes                                             |
| Output                        | 256 KiB queued/buffered bytes per connection, no unbounded application queue; close a slow consumer on excess                                                         |
| Correlation                   | At most two outstanding gateway requests (initialization or ping); duplicate, mismatched and late replies never satisfy another request                               |
| Retry                         | One connection attempt and one timer per Host; exponential ceiling from one to 30 seconds with jitter in the upper half of the interval; reset after 60 seconds ready |
| Close and shutdown            | Two-second graceful close then terminate; all process shutdown work completes within five seconds under normal local filesystem conditions                            |

Upgrade saturation at 64 active verifications or 256 live/initializing tunnels returns HTTP 503 before upgrade, without evicting an unrelated identity; it is overload, not authentication denial. The Host retries with fresh proof and normal backoff. Verification saturation does not admit a nonce; a nonce already committed before tunnel-capacity rejection remains spent. Preserve event ingress outcomes, including its existing saturation denial and valid-event 501 without acceptance or receipt.

The dial deadline starts before DNS and is not reset by TCP/TLS progress or upgrade headers. On expiry, abort the request, destroy pending sockets, cancel resolver work where supported and invalidate late callbacks before scheduling another attempt. Uncancellable resolver completion cannot install a socket or hold shutdown open. Initialization has a separate five-second post-upgrade deadline. To bound half-open connections on both sides, the gateway expires unanswered AHP ping after 10 seconds; the Host requires a valid root AHP ping within 30 seconds of initialization and each preceding valid ping. Other messages and control ping/pong do not refresh this watchdog. Missing heartbeat revokes readiness immediately and starts the two-second close grace, so stale ready transports terminate within 32 seconds of the last valid heartbeat (or initialization). Each generation owns and disposes its watchdog.

Certificate validity bounds live authority as well as admission. Carry the verified certificate expiry into the installed generation and arm an expiry timer; check validity before granting readiness or processing protocol work. At expiry, synchronously revoke authority and close with 4003, forcing termination within two seconds. A stale expiry callback cannot affect a replacement. The Host also watches its local certificate expiry and pauses even if the close frame is lost. No renewal or automatic reenrollment feature is included; restart alone cannot make expired credentials valid.

Network loss, dial timeout, heartbeat expiry, HTTP 503 and temporary server failures retry. Invalid local credentials/configuration, TLS trust failure, redirects, explicit authentication denial, unsupported protocol and protocol violation pause connection attempts with a neutral reason; the process remains available for orderly local shutdown. Explicit restart resumes attempts after operator correction or re-enable. Define private close codes 4001 for superseded and 4003 for disabled or expired credentials; both pause retries to prevent two Hosts with one identity repeatedly replacing each other. Codes are transport signals, never authorization. Proxy denials are also terminal for that supervisor run.

Emit bounded local stderr lifecycle records on transitions: `connecting`, `initializing`, `ready`, `retrying`, `paused`, `stopping`, and `stopped`. `ready` follows successful initialization only; `retrying` includes the scheduled delay and an allowlisted reason (network, dial-timeout, heartbeat-timeout or overload); `paused` includes a neutral category (configuration, credentials, trust, authentication, protocol, superseded or access-revoked) and explicit-restart guidance. Expiry is reported as credentials requiring operator correction. Do not log IDs, keys, certificates, proof, headers, raw peer payloads or raw transport errors. This local status requires no new UI or remote status API and lets operators distinguish recovery from a terminal pause.

Disconnect disposes only socket state. Shutdown first marks stopping, cancels dial/DNS/TLS work and retry timers, closes sockets and settles pending RPCs, then closes owned state once. Gateway termination does not send an execution cancellation. Every late callback becomes harmless; neither side reconnects after stopping.

### Acceptance and owner boundaries

Dependencies/packaging owns manifests, lockfile, bundle configuration, notices and exact package validation. Gateway owns admission, connection map, AHP client and committed revocation. Host owns CLI, header adapter, AHP server and supervisor. Integration owns readable fixture modules and acceptance orchestration. Public docs owns the existing public pages using `write-public-docs`. Gateway and Host can proceed after the wire contract and dependency work; integration consumes both, and docs verifies against their actual behavior.

Use real synthetic certificate chains and a local TLS termination fixture forwarding to the actual gateway process. Dial redirection is test-only and preserves public hostname, SNI, Host, certificate verification and signed authority. Exercise source Node 24 entries, isolated copied bundles and the actual `devops/package.sh` accepted gateway output separately. A separately implemented native peer signs its own attempts and serves standard AHP without importing Host or gateway protocol/signing code. Exercise the actual Host CLI against a fixture peer, including CLI signals and configuration failures.

For continuity, launch one deterministic test-only job through the real Host lifecycle's execution-owner seam. Observe its stable job identity, increasing progress and exactly one completion through a separate local fixture observation channel while severing WSS, replacing a tunnel and restarting the gateway. The test owns no substitute execution loop outside the Host. Job startup and completion counts must remain one; all children and fixture listeners have hard deadlines and cleanup. This does not claim process-crash recovery or real-driver support.

## Risks / Trade-offs

- Upstream pages evolve → Pin wire version 0.3.0 and the reviewed immutable commit above in compatibility fixtures, and fail compatibility checks on differing required shapes; do not silently adopt new features.
- Authentication succeeds but initialization fails after replacement → Keep the agent offline until a fresh valid attempt; never restore the superseded connection.
- Native optional packages can survive bundling → Exercise accepted output with no checkout, installed packages or native add-ons and verify notices and metadata.
- A transport-only Host has no real workload → Use the owned test job and label runtime drivers and session recovery as later work.
- A committed disable races response cancellation → Call revocation from the committed mutation result, independently of response delivery, and test the race.

## Migration Plan

No storage schema migration is required. Existing identities and nonce admission remain authoritative; connection state is ephemeral. Complete every owner slice and the combined regression and acceptance gate before any merge into main. All evidence uses isolated local or pre-merge CI fixtures with synthetic identities, certificates, proxy values and disposable state; no deployed service or real credential is evidence. Record exact commands, tested revision/artifact, exit results and relevant assertions for every task, including docs. Combined source, copied-bundle and actual accepted-package checks must pass on the final candidate before merge. Existing scripts continue using offline `start`; operators opt in through `tunnel`. Reverting the transport implementation restores unsupported upgrades without changing saved identity or registry data. No deployment or publication action is part of this change.
