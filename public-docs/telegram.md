# Telegram

Connect a bot to an [agent](agents.md) to send text requests from Telegram. Each request can run commands with the daemon account's privileges and incur provider charges. Use a restricted workspace and grant access only to people you trust.

## Choose who can send requests

New bots start disabled with no grants. Select **Private chats** and enter numeric user IDs under **Allowed users**. Each user has a separate history for each private topic and another for messages outside topics. Group access grants no private access.

Under **Allowed chats**, choose a group and select all topics or individual topics, including General. Use all topics for a group without topics. Within an allowed location the following rules apply when starting work. In this example only Anna is on the selected list.

| Allowed users  | Respond to           | Plain text     | Addressed text |
| -------------- | -------------------- | -------------- | -------------- |
| Everyone       | All messages         | Anna and Boris | Anna and Boris |
| Everyone       | Mentions and replies | Nobody         | Anna and Boris |
| Selected users | All messages         | Anna           | Anna           |
| Selected users | Mentions and replies | Nobody         | Anna           |

An exact mention, a command addressed to this bot or a direct reply to the bot counts as addressed. An empty selection admits nobody. Topic overrides replace individual group settings. For example, allow everyone in Engineering but select only Anna in Production. Reset that override to inherit the current group audience.

Everyone in the same group topic shares the agent's context. New participants can ask about earlier work and anyone who can read the group can see replies. Use separate topics or bots for independent histories.

## Choose who can change work

With **Steer**, any accepted private follow-up can correct a running request. In groups, suppose Anna starts work and both participants have access. Under the default steering rules, a direct reply to Anna's initiating message can qualify even without a mention.

| Follow-up                            | Mentions and replies, Anna | Mentions and replies, Boris | All messages, Anna | All messages, Boris |
| ------------------------------------ | -------------------------- | --------------------------- | ------------------ | ------------------- |
| Mention the bot                      | Steer                      | Queue                       | Steer              | Queue               |
| Reply only to the initiating message | Steer                      | Ignore                      | Steer              | Queue               |
| Reply only to the bot                | Queue                      | Queue                       | Queue              | Queue               |
| Plain text                           | Ignore                     | Ignore                      | Queue              | Queue               |

The exception ends with the request. When Boris's queued request starts, he owns it. Selecting **Any accepted message** changes which admitted messages steer without expanding access. Choose **Queue** to give each accepted message its own turn.

**Who can approve in Telegram** defaults to **Everyone with access**, including Boris during Anna's request. This covers fresh context and all offered tool choices, including persistent grants and refusals. Persistent choices can affect later requests. Choose **Request author only**, **Selected users** or **Nobody** to restrict review. Selected reviewers still need access. Decisions can always be made through the gateway dashboard or management API.

## Connect a bot

1. Create a Telegram bot with BotFather. Keep the token private. Anyone with management access can change where your bot sends requests.
2. Open **Gateways > Telegram**, choose **Add bot**, paste the token and select an available default agent. Verify the returned username and ID.
3. Enter IDs manually or choose **Detect from Telegram**. Send the displayed command within five minutes from the intended private account, group or exact topic. In groups use the qualified command shown. The first matching candidate stays fixed. Check both numeric IDs before confirming a topic. Cancel and restart detection if someone else used the code.
4. Save the rules and choose **Check readiness**. Check the revision and time. Resolve blocked checks and inspect warnings and unknowns for the affected group or agent. Detection alone grants no access. Review the effective audience and agent before enabling.

Use **Replace token** after rotating a token in BotFather. Only a token for the same bot can replace it. To change accounts, add another bot. Removing a connection deletes its credentials and retains Chats history.

The gateway encrypts tokens with a separate owner-only `telegram.key` in its data directory. Back up the stopped database and key separately. If the gateway cannot read the key, polling stops and affected bots are disabled. Restore the original key with mode `0600` under the gateway account or replace affected tokens. Check readiness and enable each bot again. Protect both backups and the running account.

## When a correction waits

The default is Steer. Override **While agent is busy** separately for private chats, a group or a topic. For example, choose Queue for Engineering and Steer for Builds. Reset Builds to inherit Queue again.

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

## Troubleshoot delivery

The gateway uses outbound HTTPS long polling. No public webhook listener is needed. Stop other pollers and remove any webhook before enabling the bot. After a conflict, correct the cause and save the connection again. Verify rejected tokens with BotFather. The gateway waits through rate limits and backs off on network errors. Restarting resumes from stored progress while Telegram retains the updates. Explicitly enabling skips older traffic.

Enable private topics in BotFather for separate threads. In groups, privacy mode can hide ordinary text and replies to an author's own request. Disable privacy mode in BotFather and re-add the bot if needed. Grant administrator rights only in trusted groups where you need reliable membership checks.

An offline or incompatible agent cannot start a request. Restore the connection and send a new request. For a failed reply, check the bot's permissions and the original topic. The bot splits long answers and retries explicit rate limits. If delivery is unconfirmed, check Telegram and Chats before resending. The gateway never redirects the answer or reruns a prompt to repair delivery.

## Review a decision privately

In a group, choose **Review** on the bot's message. Open the private link with the same Telegram account. It expires within two minutes and works once. The bot checks current access and group membership. The link gives you no private chat access. In an allowed private conversation, the bot can show choices directly.

Read the full operation, paths, command and option scopes. Select one offered option. An always choice may affect later requests. Typing a reply cannot grant permission. For lost context, starting fresh sends only the pending message. Declining, stopping or allowing the choice to expire cannot start a replacement.

The first valid response wins. A resolution notice appears in the original conversation. If a button expires, membership cannot be verified or delivery fails, check [Chats](chats.md). **Nobody** disables Telegram decisions, including old buttons, while retaining operator review.

## Find settings again

Open the sidebar on desktop or use **Toggle sidebar** on mobile. Choose **Gateways > Telegram**, then select the bot by username and numeric ID. Use **Detect from Telegram** beside the private user list or under **Allowed chats**. Choose **Check for match** and review the candidate before confirming. For a new group or topic, select the audience separately.

Choose **Inherit** in a field or **Reset to inherit** for steering triggers to follow the parent again. Check the effective audience and save settings before running **Check readiness**. A stale edit needs a fresh review. Discard edits to reload the saved rules.
