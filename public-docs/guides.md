# Guides

You can enroll an Agent Host and open a tunnel with the gateway. Telegram
tasks remain planned. If you're starting a chat, see the
[quickstart](quickstart.md).

For the channel registration workflow, see
[channels and chat access](channel-access.md).

## Enroll an Agent Host

An administrator must first configure the gateway's [admin settings and agent
origin](reference.md#administrative-settings), initialize a protected gateway
store, and start the gateway with that store. The Agent Host needs its own
initialized, protected store and a terminal with hidden input. Keep the two
stores separate. The administrator must share each invitation through a trusted
channel; anyone holding it can enroll once before it expires.

Before enabling enrollment on an existing store, stop its users and preserve a
coherent private backup of the whole directory, including SQLite sidecars.
First registry startup migrates gateway v1 through v2 to v3; an existing gateway
registry v2 store migrates to v3 on writable open. First host `connect` migrates
Agent Host v1 to v2. These migrations commit atomically. If startup or
connection is interrupted, stop all store users and inspect with `storage status`
before retrying; a gateway store may still use its previous schema or already
be at v3. Do not edit the schema or
discard the private identity. An older build cannot open a newer schema it does
not support. To roll back, stop all users and restore the matching pre-migration
backup as a whole; changes recorded after that backup are lost. There is no
schema downgrade. Removing `GATEWAY_AGENT_ORIGIN` stops registry routes on the
current build but does not erase registry records or convert the store.

1. In the protected Gateway Admin page, select **Issue link** under **Agent
   registry**. Copy the full `https://agent.example.test/connect#…` link when
   it appears. The `agent.example.test` name is fictional; use your configured
   agent origin. The page shows the link only once.
2. If registration passes through an access proxy, configure the optional
   [Agent Host proxy headers](reference.md#agent-host-proxy-header-configuration)
   on the Host before `connect`. The configured origin must match the link's
   origin exactly. Keep the referenced environment values private.
3. On the Agent Host, set `host_state_dir` to its initialized, protected state
   directory and run the command below. At **Enrollment link:**, paste
   the full link and press Enter. Input is hidden; keep the link out of command
   arguments, shell history, logs and shared screens.

   ```sh
   pnpm --filter '@agent-gateway/agent-host' run start connect --state-dir "$host_state_dir"
   ```

4. Expect `Agent enrollment complete.` and exit `0`. Then run:

   ```sh
   pnpm --filter '@agent-gateway/agent-host' run start start --state-dir "$host_state_dir"
   ```

   Expect `Agent ready: <agent-id>` and exit `0`. This is an offline identity
   check; it does not connect an agent session. The administrator can select
   **Refresh registry** to see that ID listed as **Offline**.

Enrollment does not start a tunnel. The
[tunnel command](#open-an-agent-tunnel) is a separate opt-in; event
delivery and online presence are unavailable in this version. See the
[signed request contract](reference.md#signed-agent-request-contract) if you
build a native integration.

If `connect` prints `Enrollment unavailable. No registration was sent.`, fix
the input, store or connection and retry with a valid link. If it prints
`Enrollment outcome uncertain. Local identity was retained; run start to inspect
it. If still pending, use a new link for the same origin.`, run `start` first.
If `start` shows the same ID as the registry, keep that identity: the response
may have been lost after the gateway committed enrollment. If it reports
`Host identity pending or unavailable.`, ask the administrator for a **new**
link for the **same origin** and run `connect` again. The pending private key is
reused. The old link may already have been consumed; never assume a failed
response means it is safe to reuse. If the origin differs, stop and investigate
before proceeding. An already enrolled store cannot enroll again.

## Open an agent tunnel

Use `tunnel` to keep an outbound connection open using your saved enrollment.
The default Host advertises no backends or sessions: opening a tunnel does not
start a runtime. Internal observation recovery is available; conversation
controls, runtime drivers and event delivery remain unavailable.

You need built Host and gateway applications, an enabled enrollment
with an unexpired certificate, and the Host's protected state directory. The
gateway administrator must provide a reachable agent HTTPS origin on port 443
with a valid TLS certificate and WebSocket forwarding. If an access proxy is
required, supply the same [proxy configuration](reference.md#agent-host-proxy-header-configuration)
and referenced environment values to the tunnel process.

1. Stop other processes using the Host store. Set `host_state_dir` to the
   absolute directory used for enrollment. Run the existing offline check:

   ```sh
   pnpm --filter '@agent-gateway/agent-host' run start start --state-dir "$host_state_dir"
   ```

   Its `Agent ready: <agent-id>` result confirms local identity only. It does
   not check gateway reachability or whether the administrator disabled access.

2. Run the command from the repository root after
   [building the Host](local-development.md#agent-host-and-telegram-diagnostics):

   ```sh
   pnpm --filter '@agent-gateway/agent-host' run start tunnel --state-dir "$host_state_dir"
   ```

3. Keep the process running and watch stderr. `tunnel ready` means protocol
   initialization or reconnect succeeded. It does not mean session discovery is
   complete or every chat is current. `tunnel retrying` includes `reason` and `delay-ms`;
   let it retry temporary outages. `tunnel paused` includes a reason and
   restart guidance. A paused process stays running but makes no new attempts;
   stop it before correcting the cause and restarting. The admin registry still
   displays **Offline**, even when the tunnel is ready.
4. Stop with Ctrl+C and wait for `tunnel stopped` and process exit before
   reopening the store.

For `paused`, follow the [failure guidance](reference.md#tunnel-failures-and-limits).
After an administrator re-enables access, stop and restart the intended Host.
Restarting cannot repair an expired certificate; no renewal command or automatic
reenrollment is provided. Keep the saved identity.

## Understand observation after an outage

You need no additional command to recover observation. After an authenticated
connection returns, the gateway uses matching retained state to reconnect, or
initializes and discovers sessions afresh when that state is unavailable. It
always refreshes the session catalogue. The production Host returns current
snapshots of its process-owned state; a compatible native peer may replay actions.

During an outage, cached observations are stale. A successful handshake can
precede discovery or exceed the available observation capacity, so `tunnel ready`
is not a completeness indicator. Missing state after recovery cannot establish
that a turn failed or that someone approved a pending request. See
[recovery and coverage](reference.md#observation-recovery-and-coverage) for limits.

Socket loss and gateway restart do not themselves restart or cancel locally
owned work. Losing the Host process is different: there is no runtime driver,
durable execution recovery or guarantee that work continues after process loss.
A restarted default Host again has an empty catalogue. There is no remote session
API, session CLI, conversation UI or approval action in this implementation.

## Manage invitations and agents

Only the designated administrator can use these controls. The protected page
lists active, unexpired links by ID and expiry; it never redisplays their
tokens. **Save lifetime** sets the default for later links to an integer from
1 to 60 minutes (15 minutes initially). **Revoke** invalidates an active link.
**Disable** and **Re-enable** update an enrolled agent's registry flag. The
current page reports every agent **Offline**; it does not provide presence or
session controls. After a denied request or lost response, select **Refresh
registry** and inspect the committed state before repeating an operation.
For a lost invitation response, issue a new link; the old token cannot be
retrieved. If the old link is still listed, revoke its ID first.

Saved **Disable** changes also end the current connection. See
[disable and restore tunnel access](access.md#disable-and-restore-tunnel-access).

## Resume a conversation (planned)

1. Send `/sessions` in the main chat.
2. Choose the agent and the conversation you want to continue.
3. Check the conversation history in the topic before sending your reply.

Your message continues the selected conversation with its earlier context.

## Review a pending request (planned)

An agent may ask for permission before it takes an action. Anyone with
[access to that agent](access.md) can respond, so check that the request
is still open.

1. Send `/pending` to find unanswered requests.
2. Check which agent is asking and what it wants to do.
3. Choose **Allow** to approve the action or **Deny** to refuse it.

Once the decision is recorded, the request should leave the pending list.
