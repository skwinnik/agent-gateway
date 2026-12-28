# Guides

The enrollment guide below uses the available gateway registry. The Telegram
tasks later on this page remain proposed. If you're starting a chat, see the
[quickstart](quickstart.md).

## Enroll an Agent Host

An administrator must first configure the gateway's [admin settings and agent
origin](reference.md#administrative-settings), initialize a protected gateway
store, and start the gateway with that store. The Agent Host needs its own
initialized, protected store and a terminal with hidden input. Keep the two
stores separate. The administrator must share each invitation through a trusted
channel; anyone holding it can enroll once before it expires.

Before enabling enrollment on an existing store, stop its users and preserve a
coherent private backup of the whole directory, including SQLite sidecars.
First registry startup migrates gateway v1 to v2; first host `connect` migrates
Agent Host v1 to v2. These migrations commit atomically. If startup or
connection is interrupted, inspect the stopped store with `storage status`
before retrying; it may already be v2. Do not edit the schema or discard the
private identity. An older build that only accepts v1 cannot open a v2 store.
To roll back to that build, stop all users and restore the matching pre-migration
backup as a whole; any enrollment recorded after that backup is lost and needs
a fresh invitation when you return to the newer build. Removing
`GATEWAY_AGENT_ORIGIN` stops registry routes on the current build but does not
erase v2 records or convert the store back to v1.

1. In the protected Gateway Admin page, select **Issue link** under **Agent
   registry**. Copy the full `https://agent.example.test/connect#…` link when
   it appears. The `agent.example.test` name is fictional; use your configured
   agent origin. The page shows the link only once.
2. On the Agent Host, set `host_state_dir` to its initialized, protected state
   directory and run the command below. At **Enrollment link:**, paste
   the full link and press Enter. Input is hidden; keep the link out of command
   arguments, shell history, logs and shared screens.

   ```sh
   pnpm --filter '@agent-gateway/agent-host' run start connect --state-dir "$host_state_dir"
   ```

3. Expect `Agent enrollment complete.` and exit `0`. Then run:

   ```sh
   pnpm --filter '@agent-gateway/agent-host' run start start --state-dir "$host_state_dir"
   ```

   Expect `Agent ready: <agent-id>` and exit `0`. This is an offline identity
   check; it does not connect an agent session. The administrator can select
   **Refresh registry** to see that ID listed as **Offline**.

Tunnel connection, event delivery and online presence are unavailable in this
version; enrollment does not start them.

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

## Resume a conversation

1. Send `/sessions` in the main chat.
2. Choose the agent and the conversation you want to continue.
3. Check the conversation history in the topic before sending your reply.

Your message continues the selected conversation with its earlier context.

## Review a pending request

An agent may ask for permission before it takes an action. Anyone with
[access to that agent](access.md) can respond, so check that the request
is still open.

1. Send `/pending` to find unanswered requests.
2. Check which agent is asking and what it wants to do.
3. Choose **Allow** to approve the action or **Deny** to refuse it.

Once the decision is recorded, the request should leave the pending list.
