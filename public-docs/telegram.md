# Telegram

Connect a bot to an [agent](agents.md) to send text requests from Telegram. Each request can run commands with the daemon account's privileges and incur provider charges. Use a restricted daemon account and grant access only to people you trust.

In **Agents**, check **Configuration** before enabling a bot. With **None**, each Telegram session has its own temporary directory. With **Host path**, sessions using the same directory, such as `/srv/app`, share files. Changing the saved workspace leaves the original setting in earlier chats and makes them read-only.

## Choose who can send requests

A new bot stays idle until you enable a connection on an agent. Each connection starts disabled with no grants. In its **Settings**, select **Enable private chats** and select people from **Private users**. If several people share a name, choose **Add user** and verify the person in Telegram before granting access. Each user has a separate history for each private topic and another for messages outside topics. Group access grants no private access.

Under **Allowed chats**, choose a group and select all topics or individual topics, including General. Use all topics for a group without topics. Within an allowed location the following rules apply when starting work. In this example only Anna is on the selected list.

| Allowed users  | Respond to           | Plain text     | Addressed text |
| -------------- | -------------------- | -------------- | -------------- |
| Everyone       | All messages         | Anna and Boris | Anna and Boris |
| Everyone       | Mentions and replies | Nobody         | Anna and Boris |
| Selected users | All messages         | Anna           | Anna           |
| Selected users | Mentions and replies | Nobody         | Anna           |

An exact mention, a command addressed to this bot or a direct reply to the bot counts as addressed. An empty selection admits nobody. Topic overrides replace individual group settings. For example, allow everyone in Engineering but select only Anna in Production. Reset that override to inherit the current group audience.

Everyone in the same group topic shares the agent's context. New participants can ask about earlier work and anyone who can read the group can see replies. Use separate topics or bots for independent histories.

### Split one bot between agents

Connect the same bot on Developer and DevOps. In each connection's **Settings**, select **Enable private chats**. Under **Private users**, select Anna on Developer and Boris on DevOps. Each user can belong to only one connection per bot, even when private chats are disabled. Anna's private threads all reach Developer. You can give Anna access to a different agent on another bot.

For Engineering, give Developer **All topics** with **Everyone**. In the DevOps connection, add the same group under **Selected topics**, add Production and allow only Anna. Boris can use Developer in Builds and future topics. In Production he gets no response, even with a mention. A General assignment only applies in a forum. A group without topics needs **All topics**.

Production inherits only DevOps settings. Disabling DevOps or losing its runtime keeps Production reserved. To let Anna request work but reserve approvals for operators, choose **Nobody** for Production. Opening a group review privately uses the group's current rights and membership. It gives no access to the agent in private chats.

## Choose who can change work

With **Steer**, any accepted private follow-up can correct a running request. In groups, suppose Anna starts work and both participants have access. Under the default steering rules, a direct reply to Anna's initiating message can qualify even without a mention.

| Follow-up                            | Mentions and replies, Anna | Mentions and replies, Boris | All messages, Anna | All messages, Boris |
| ------------------------------------ | -------------------------- | --------------------------- | ------------------ | ------------------- |
| Mention the bot                      | Steer                      | Queue                       | Steer              | Queue               |
| Reply only to the initiating message | Steer                      | Ignore                      | Steer              | Queue               |
| Reply only to the bot                | Queue                      | Queue                       | Queue              | Queue               |
| Plain text                           | Ignore                     | Ignore                      | Queue              | Queue               |

The exception ends with the request. When Boris's queued request starts, he owns it. Selecting **Any accepted message** changes which admitted messages steer without expanding access. Choose **Queue** to give each accepted message its own turn.

**Who can approve in Telegram** defaults to **Everyone with access**, including Boris during Anna's request. This covers fresh context and all offered tool choices, including persistent grants and refusals. Persistent choices can affect later requests. Choose **Request author only**, **Selected users** or **Nobody** to restrict review. Selected reviewers still need access. These restrictions apply only in Telegram. You can still decide in **Chats** or through the management API.

## Save users, groups and topics

After you [register a bot](#connect-a-bot), you can save entries before creating an agent. The directory is shared by all Telegram bots on this gateway. Saving a person or location grants no access.

Open **Users & Groups** from the sidebar.

- With labels visible, use the arrow beside **Telegram** under **Gateways** to reveal **Users & Groups**. The **Telegram** label opens the bot list.
- On the icon rail, select the Telegram paper plane and choose **Users & Groups** from the menu.
- On a phone, choose **Toggle sidebar** and follow the labelled path.

1. Choose **Add user**, **Add group** or **Add topic**. If you have several bots, select the one that should receive the command.
2. Choose **Copy command**. Within five minutes, have the intended person send the command to the bot privately, or send the bot-addressed command in the exact group or forum topic. An idle bot listens temporarily for setup.
3. Choose **Check for match**. Verify the name and ID. The first valid match stays fixed. If the wrong person used the command, cancel and start again.
4. Choose **Save user**, **Save group** or **Save topic**. A topic also saves its parent group. Adding a group or topic does not add its members.

The directory and dropdowns number entries with matching names. These numbers indicate positions in the list and may change when the directory changes. A missing name appears as **Unnamed user**, **Unnamed group** or **Unnamed topic**. To verify an entry, repeat detection from its dropdown and check the ID before saving. Repeating detection for the same ID updates the available name. Existing rules keep their IDs. The directory starts empty and never imports entries from rules or conversations.

### Add a missing entry while editing a rule

Suppose you selected Engineering and set an audience, but Production is missing. In **Choose topic**, select **Add topic**. Send the command in Engineering’s Production topic and verify the match. **Save topic** selects it in your draft and preserves your other edits. Only topics from Engineering appear in this list. Changing the group resets the group rule.

You can also choose **Add user** or **Add group** from their dropdowns, even when the list is empty. The form uses the current connection’s bot. **Cancel** leaves the draft unchanged. **Discard edits** keeps any entries you already saved in the directory.

## Connect a bot

1. Create a Telegram bot with BotFather. Keep the token private. Anyone with management access can change where your bot sends requests.
2. Open **Gateways > Telegram**, choose **Add bot > Add by token**, paste the token and choose **Verify and add**. Verify the username and numeric ID. You can add the bot before creating any agents.
3. Open **Agents**, select the agent by name and check its daemon and runtime under **Configuration**. Under **Gateways**, choose **Connect > Telegram bot**. Select the bot by username, then choose **Connect**. If no bot is available, follow **Add bot**. After registration, choose **Connect > Telegram bot** again. Registration alone grants no access.
4. Open **Settings** on the bot card. Select saved users under **Private users** or select a group under **Choose group**. For one topic, use **Selected topics** and **Choose topic**. You can [add missing entries](#add-a-missing-entry-while-editing-a-rule) in place. A user saved through a different bot is available immediately.
5. Set the audience and choose **Save settings**. Changes to an already enabled connection apply immediately. Choose **Check readiness** on this connection. Review group delivery, reviewer verification, reactions and steering. Check the revision and time. Resolve blocked checks and inspect warnings and unknowns for the affected location. A new group starts with no selected topics or users.
6. Turn on the switch beside the bot name. Review the agent, audience and reserved topic exceptions, then choose **Confirm**. The first enabled connection starts polling automatically.

The switch shows the saved value during review. **Cancel** leaves it unchanged. If the gateway rejects the change or reports a newer revision, check the latest settings and start a new review.

Follow the bot's username to **Gateways > Telegram** to see its polling status. On the **Configure** tab, choose **Check readiness** to check identity, polling and private topics.

On **Agents**, hover over **Error** or **Not ready**, focus the status with Tab or tap it to see the cause and next step. Select the agent's name or the rest of the row to open that bot's settings under **Gateways**. If the list is empty, choose an agent to connect.

The status beside an agent name describes its [runtime binding and daemon](agents.md#add-an-agent). For example, a **Ready** agent can have its connection switched off while the bot polls for another agent. Follow **Deleted agent** to review and release a retained connection.

### Read the bot table

Open **Gateways > Telegram** to see standalone bots and managers at the top level. Each managed bot appears under its direct manager. For example, if `@studio_bot` manages `@team_bot` and `@team_bot` manages `@ops_bot`, expand both managers to reach `@ops_bot`. Use the arrow beside a username to collapse or expand a branch. Select the username to open the account.

| Column         | What to check                                                                                                                                  |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**     | **Ready** means the bot is polling for messages. Inspect **Not ready** for polling or token synchronization failures.                          |
| **Polling**    | **Idle** means no agent connection is active. **Connecting** means polling is starting. Check the diagnostic if you see **Error**.             |
| **Management** | **Ready** means the bot can manage other bots even while its own polling is **Idle**. A manager error can leave its children polling normally. |
| **Agents**     | These agents have saved connections. Open the bot's **Agents** tab to check each connection and its audience.                                  |

Hover over a diagnostic label, focus it with Tab or tap it to read the details. Press Escape to dismiss the hint. For a management conflict, inspect **Error** in **Management**.

When you collapse a branch, **Status** shows the manager's own state and counts hidden rows that need attention. If `@ops_bot` has a polling failure and shows **Review connections**, it counts once. A request awaiting review under `@studio_bot` brings the total to **2 need attention**. A request still waiting for Telegram adds nothing.

### Create a managed bot

Use a manager to register another bot without copying its token. **The manager can obtain and revoke tokens for bots it manages.** Protect its credentials. The gateway never chooses a manager automatically, even if you enabled management in Telegram.

Without a ready manager, **Create managed bot** is disabled in **Add bot**. You can still use **Add by token** if management is unavailable.

1. Under **Gateways > Telegram**, open a registered bot. On **Configure**, turn on **Bot Management Mode**, review the token permissions and choose **Confirm**. The switch shows the saved setting. Wait for management to show **Ready** before creating a bot.
2. Choose **Add bot > Create managed bot** on the Telegram list or **Create managed bot** under **Gateways > Connect > Telegram bot** on an available agent. Choose a manager, enter the bot name and username and choose **Get creation link**.
3. Have the intended creator open the form in Telegram and confirm creation. Keep the requested username. Capitalization can differ. If they use another username, choose **Cancel request** and use **Add bot > Add by token** with the resulting bot's token. Cancellation and expiry cannot undo creation in Telegram.
4. Within five minutes, check the observed bot name, username and numeric ID and the creator's name and numeric ID. If either identity is wrong, cancel. A matching username alone cannot identify who opened the link. Choose **Register bot** only after checking both IDs.
5. On the Telegram page, verify the saved account and its **Managed by** link. If you started from an agent, verify the bot selected on return and choose **Connect**. Follow the [connection steps](#connect-a-bot) to grant access and enable the connection.

Management can be on while its health shows **Connecting** or **Error**. Check the diagnostic, token, network and competing pollers, then choose **Retry management** and confirm. A ready manager can listen for creation events while ordinary polling is **Idle**.

To resume on **Gateways > Telegram**, expand the manager and select the requested username in its **Request** row. **Waiting for Telegram** means the gateway is still waiting for a match. **Review registration** means you can check both identities. If the row shows **Unavailable**, choose **Retry**. From an agent's **Gateways** tab, use **Connect > Telegram bot** and choose **Review request** for the manager.

After registration, the saved bot replaces the request in the table. If you lose the response, check for that bot before starting over. Cancelled, expired and invalidated requests disappear. Editing the manager invalidates open requests. Start a new request after expiry or invalidation.

Creating a bot grants its creator and the manager's audience no agent permissions. The gateway checks each connection's rules and leaves Telegram's own user restrictions unchanged. Messaging a manager cannot authorize registration or list agents.

### Maintain managed bots

Open the bot's **Configure** tab under **Gateways > Telegram**. The **Managed by** link identifies its direct manager. A bot can have a manager and manage other bots itself.

- **Without a manager**, choose **Bot token > Change**. In **Change token**, enter a token from BotFather for the same bot and choose **Verify and change**. To switch accounts, add another bot. From an agent's **Gateways** tab, follow the bot's username to reach **Configure**.
- **With a manager**, use **Rotate token** on **Configure** or on the agent's **Gateways** card. **Other clients using the current token lose access immediately.** Check the username and choose **Confirm** to revoke the token or **Cancel** to leave it alone. The gateway verifies and stores the replacement without showing it.

If the gateway cannot verify the relationship, choose **Retry**. If **Rotate token** is disabled, open the direct manager and check **Bot Management Mode**. Turn on the switch if it is off, wait if it is connecting or correct the reported problem and retry management. An unavailable manager does not stop a child with a working token.

**Rotation unconfirmed** means Telegram might already have revoked the token. Wait for the account to refresh. A working connection cannot confirm that rotation succeeded. If you still need to revoke access, choose **Rotate token** again and confirm a new rotation. This revokes whichever token is current, even one issued by the previous attempt.

If Telegram rejects the saved token during startup, polling or delivery, the gateway asks the ready manager for the current token and verifies the bot automatically. This does not revoke a token. Eligible connections resume with their assignments and history. Check **Chats** and Telegram for a failed reply. Synchronization does not resend it.

**Review connections** means Telegram reported a different user ID. The gateway pauses the bot's connections, cancels pending work and keeps assignments reserved. Verify the account and reported user. On the bot's **Agents** tab, follow each connection and review the saved audience before turning the connection switch back on and choosing **Confirm**. Synchronizing or rotating a token leaves this review in place. The reported user gets no new access.

When turning off **Bot Management Mode** or choosing **Remove bot**, review the affected bots before confirming. Disabling ends live requests and suspends manager actions while retaining links. Removing a manager moves its direct children to the top level. After refresh, those accounts offer **Change**. Their own children stay under them. Their valid tokens and connections still work. Removing a managed bot deletes only its local credentials and connections. Local removal cannot delete a bot or revoke a manager's authority in Telegram.

### Move, pause or remove access

To move Pavel from Agent to Gateway Coder, open the same bot on Gateway Coder.
Enable private chats and select Pavel under **Private users**. Choose **Review move**.
Check the bot username and Pavel's name. **Before** shows Agent and **After**
shows Gateway Coder. Check that the connection and private chats are enabled.
A disabled connection or unavailable agent keeps the reservation but cannot receive requests.

Choose **Confirm move** to save both sides together. Changing agents stops affected work.
The next eligible request starts a new conversation. Earlier history stays in **Chats**.
Choose **Cancel** to keep editing without saving.

For a group, check **Audience** for each affected scope. Moving **All topics** leaves
explicit reservations such as **General** in place unless you move them too.
To release Production in the [Engineering example](#split-one-bot-between-agents),
remove its topic rule on DevOps and choose **Review release**. **After** shows
Developer and **Everyone** through **All topics**. Without a group default, it
shows **No access**. Choose **Confirm release** to save. If the draft also moves
an assignment, review both changes under **Review move** and choose **Confirm move**.

- Turning off a connection stops active work and discards queued requests. Use the switch on its card and choose **Confirm**. It keeps its assignments and eligible chat history. Other connections continue working. When you disable or disconnect the last enabled connection, the bot returns to **Idle**.
- **Disconnect** removes a connection and releases its assignments. Review any successor before confirming. Reconnecting starts with empty settings. When a location changes agents, the next request starts fresh. Previous history stays in Chats.

The gateway encrypts tokens with a separate owner-only `telegram.key` in its data directory. Back up the stopped database and key separately. If the gateway cannot read the key, affected bots report an error and stop polling. Their connection settings stay intact.

**Enabled connections can resume as soon as credentials are restored.** Restore the original key with mode `0600` under the gateway account and restart the gateway. Run **Check readiness** and verify the polling status. If the key is lost, only unlinked accounts accept manual replacement. A linked bot needs its manager's working credential for automatic synchronization.

## Upgrade from a default agent

1. Stop the gateway and pause management scripts. Back up the stopped database and keep the matching `telegram.key` in a separate protected backup. Keep the previous gateway version for recovery.
2. Upgrade the gateway and dashboard together. Update [management clients](management-api.md#manage-telegram-bots) before resuming automation. Startup converts the rules automatically before polling. Previously active connections can resume processing immediately.
3. Open each bot under **Gateways > Telegram** and follow each connection on its **Agents** tab. The former default agent keeps private users. Group and topic destinations keep their effective settings, including empty lists. Connections created from a single policy inherit the old bot's enabled state. If you already had separate connections, only those previously enabled on an enabled bot stay on. Review paused connections before enabling them individually.
4. Verify the bot identity, private users, topic exceptions, approval rights and retained history. Run **Check readiness** on the bot and on each connection. Restart any unfinished detection.

If conversion fails, keep the gateway stopped. To roll back, restore the previous version with its matching database and key. **If new traffic arrived after the backup, do not resume polling from the stale copy.** First preserve the newer database and reconcile update receipts, pending requests, decisions and external effects to avoid repeating work.

## When a correction waits

The default is Steer. Override **While agent is busy** separately for private chats, a group or a topic. For example, choose Queue for Engineering and Steer for Builds. Choose **Inherit: Queue** in Builds to follow Engineering again.

A correction waits in arrival order if the agent is preparing, reconnecting, stopping, waiting for a decision or lacks [compatible steering](runtimes.md). If the agent confirms it did not use a correction, the gateway can queue it even after the original request finishes. When consumption is uncertain, check Chats before taking action. The gateway never repeats it automatically.

## Check progress and control the conversation

Anyone with access can use these commands in the current bot, chat and topic. This includes stopping another person's work. In groups with several bots, append the bot's username to the command.

| Command   | Result                                                                                                                                    |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `/status` | Read the current phase and number waiting.                                                                                                |
| `/queue`  | See the waiting order, authors, message references and pause state.                                                                       |
| `/stop`   | Request cancellation of the current turn. Earlier actions may still take effect. An operator can review and resume waiting work in Chats. |
| `/new`    | Retire an idle conversation with an empty queue. The next request starts fresh. The previous history remains in Chats.                    |

The bot marks a queued message with ✍️ and replaces it with 👀 when the request starts. ⚡ means the agent confirmed a correction. If the chat disallows reactions, use the status and queue commands.

For example, `/queue` shows each sender's Telegram ID and the original message number in waiting order.

```text
Waiting (paused)
1. Anna (10)
   Message 41
2. Pavel (20)
   Message 43
```

### Follow a reply as it arrives

Telegram shows **typing** while the agent prepares a reply, writes or runs tools. The bot refreshes this indicator every four seconds and after posting a message. Queued requests wait their turn. The indicator pauses while the agent waits for approval, a fresh context decision or reconnection. Once work stops, Telegram can take up to five seconds to clear the indicator.

The bot updates each reply in place. If the agent writes a note, runs two tools and answers, you see three messages in the original chat or topic.

1. The first reply appears while work continues.

   ```text
   Checking tests.
   ```

2. Both tools share a message. Each line updates as its status changes.

   ```text
   Execute completed
   Read completed
   ```

3. The final reply arrives separately.

   ```text
   No tests found.
   ```

In private chats and groups, tool lines show only the action type and status. An active command appears as `Execute in progress`. If both fields are missing, the line reads `Tool status unknown`. Use the separate [review prompt](#review-a-decision-privately) to inspect a permission request. The agent's own replies can still contain commands or paths.

Long replies and long lists of tools continue in additional messages. If the request stops or fails, the text already delivered stays visible. Check the outcome before relying on a partial reply.

## Troubleshoot delivery

The gateway uses outbound HTTPS long polling. No public webhook listener is needed. Stop other pollers and remove any webhook before enabling management or the first connection. After a conflict, correct the cause and retry management or save the connection again. For a rejected token, [check the bot's manager relationship](#maintain-managed-bots). The gateway waits through rate limits and backs off on network errors. Restarting resumes from stored progress while Telegram retains the updates. Each connection ignores messages sent before its most recent activation.

Enable private topics in BotFather for separate threads. In groups, privacy mode can hide ordinary text and replies to an author's own request. Disable privacy mode in BotFather and re-add the bot if needed. Grant administrator rights only in trusted groups where you need reliable membership checks.

An offline or incompatible agent cannot start a request. Restore the connection and send a new request. For a failed reply, check the bot's permissions and the original topic. The bot retries explicit rate limits.

**Check an unconfirmed delivery before repeating a request.** An edit marked **unknown** may already be visible in Telegram. Repeating the request can repeat actions the agent took.

1. In [Chats](chats.md#review-telegram-decisions), choose **Read-only** and open the Telegram thread.
2. Open **Chat details** and find the request under **Telegram activity**. Each reply or tool message has its own delivery result.
3. Compare the latest text in the original Telegram topic with the transcript and check the agent's outcome. The gateway never redirects a reply or reruns a request to repair delivery.

## Review a decision privately

In a group, choose **Review** on the bot's message. Open the private link with the same Telegram account. It expires within two minutes and works once. The bot checks current access and group membership. The link gives you no private chat access. In an allowed private conversation, the bot can show choices directly.

Check the original request, sender ID, chat and topic at the top of the private review.

```text
Request 1
Sender 10
Chat -5
Topic general
```

For an [MCP tool](mcp.md), the group sees a review link and status.
The private review includes the server, tool and arguments. Check all three
before choosing **Allow once** or **Reject once**. Use **Chats** if the full
request does not fit in Telegram. Management users can review it there too.
The agent may include results in its public reply. If the outcome is unknown,
check the service before sending another request.

Runtime approvals are separate. Read the full operation, paths, command and option scopes. Select one offered option. An always choice may affect later requests. Typing a reply cannot grant permission. If recovery fails because the session is lost, check the request number and pending text in the private review. “Start a fresh session with the pending message? The chat’s original instructions still apply if set. Earlier messages won’t be sent.” Choose **Start fresh** to confirm. This starts with an empty directory for **None** and reuses the configured directory for **Host path**. A successful recovery keeps the existing session. To use the agent’s current instructions, use `/new` when idle and send a new request. Declining, stopping or allowing the choice to expire cannot start a replacement.

The first valid response wins. A resolution notice appears in the original conversation. If a button expires, membership cannot be verified or delivery fails, check [Chats](chats.md). **Nobody** disables Telegram decisions, including old buttons, while retaining operator review.

## Find settings again

Choose **Telegram** in the sidebar or its icon menu. From **Users & Groups** or **Bot details**, choose **Telegram** in the header to return to the bot list. Select the bot by username and check its numeric ID and polling status.

- On **Configure**, change or rotate the token, manage other bots or check readiness.
- On **Agents**, select an agent to open its connection settings. Review **Connection defaults**, **Private chats** and **Allowed chats**. Use the dropdowns to choose entries or start detection. Select the audience separately for each new group or topic, then choose **Save settings**.
- To remove the bot from the gateway, choose the **Remove bot** trash icon on the right of the header on either tab. Review the affected bots before confirming.

Choose **Inherit** in a field or **Reset to inherit** for steering triggers to follow the parent again. Check the effective audience and save settings before running **Check readiness**. If the bot changed during your edit, choose **Discard edits** and review the saved rules again.
