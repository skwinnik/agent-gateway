# Run and review chats

Open [Chats](http://127.0.0.1:8080/#/chats) to work with a [gateway agent](agents.md).
**Sending a message can incur provider charges.** Built-in has no native host file tools. Enabled [MCP tools](mcp.md) can change data in connected services. External programs, including an external runtime named `pi`, can change files with the daemon account’s permissions.
Anyone with management access can read messages, paths and tool requests
and make decisions. Keep secrets out of the conversation.

## Start a Web chat

1. Choose **New chat** or use the icon on an agent's row. Select an available
   agent and check the daemon name, runtime and workspace. **None** appears on its own. **Host path** shows the directory, for example `/srv/app`.
2. Choose **Start chat**. Creating or opening a chat runs nothing. Each chat
   has separate history and agent context, even for the same agent.
3. Check **Web**, the original host, runtime and workspace above the messages. **Built-in** identifies the bundled runtime even if the agent has since moved.
   After an upgrade, earlier **Demo** replies stay labeled. The next send is
   live. The agent receives the new message and any original chat instructions.
4. Type a message. Use Shift+Enter for a line break and Enter or **Send message**
   to submit. Watch the reply and tool activity.

## Watch a turn with Debug

**Debug can show sensitive instructions, earlier messages and tool details.**
Anyone with management access can open it. Keep the screen private and
avoid putting secrets in messages. The gateway filters credentials and
omits private fields, but sensitive prose may remain visible.

1. In a Web chat or an active Telegram conversation, open **Chat actions**
   (the three dots beside **Chat details**) and choose **Debug**.
   Wait for **Live** before sending if you want to see
   setup. **Waiting for activity** means you can leave it open. Opening
   Debug sends no message.
2. On a narrow screen, switch to **Chat** to type, stop work or review
   a decision. Switch back to **Inspector** to see events that arrived
   while you were away. For Telegram, send the message in Telegram.
   Participants never receive the diagnostics.
3. In **Timeline**, expand a row to read the JSON. Match requests and
   responses within the same turn by process, direction of initiation
   and request ID. Opening a tool row grants no permission. Built-in Pi
   shows assistant and compaction calls separately. External programs
   show ACP activity only.
4. Choose **Instructions** to [compare the agent and chat settings](agents.md#verify-instruction-delivery).
   If you join mid-turn, you can inspect later events. A missing request
   or omitted text cannot tell you what was sent.

**Reconnecting** means observation was interrupted. If the daemon is
offline, reconnect it and choose **Retry Debug**. An unavailable inspector
does not determine the outcome of the turn. Check the conversation before
sending anything again.

Debug keeps a bounded view in memory. Gaps and removed entries cannot be
replayed. **Clear** removes your displayed events and keeps watching.
Close Debug, change conversations, leave Chats or reload to discard the
view and stop watching. Neither action changes chat history or another
viewer’s panel.

## Queue follow-up messages

While the agent is working, press Enter or choose **Queue message** to save
the next message. The gateway sends one message at a time in the order shown
above the input. It continues even if you switch chats or close the tab.
In a Telegram queue, the sender appears above each waiting message. Use the **×** beside a waiting message to remove it before it starts.

After **Stop**, a failure, a refusal or a limit, review the result and choose
**Resume queue** when ready. If a chat becomes permanently read-only, the
gateway discards its waiting messages.

## Review a tool or stop work

In Web and Telegram threads, each [MCP call](mcp.md) appears on the left
with the agent, even before the first reply. Its row shows the server,
exact tool name and current status. Calls without saved names show **MCP**.
Repeated calls have separate rows that update in place. These rows are
read-only and show no arguments or results.

Under **Ask**, check the server, tool and full arguments in the separate
**MCP permission requested** panel. Treat them as untrusted text. Anyone
with management access can see the pending request. **Allow once** authorizes
just this call. **Reject once** declines it. When the request closes, the
panel disappears. Check the call's status in the thread. If it says
**Outcome unknown**, check the connected service before trying again.

A runtime can also ask for its own approval independently of MCP access.
Read each permission request separately. Check the operation, full command
and paths. Invisible control characters appear as Unicode escapes. Check
the scope before choosing. **Allow once** and **Reject once** apply to this
request. **Always allow** and **Always reject** can affect later requests.
The agent controls how it remembers a persistent choice. If you cannot
verify the request, reject it or stop the turn. Choices expire after five
minutes. A permission prompt does not sandbox the agent.

Choose **Stop** while the agent is working or waiting. This closes open
decisions. Wait for the actual result. A normal completion can arrive while
the turn is stopping. Stop cannot undo earlier changes. A refusal or limit
ends that turn without an automatic retry.

## Recover after an interruption

If the list says **Could not load chats**, wait for the gateway to reconnect
and choose **Retry**. This reloads the list with your filters. If the thread
says **Could not open this chat**, use **Retry** there to reopen it.

Closing a tab or leaving a chat keeps the turn running. Reopen it for the
latest saved text and result. If a submission response was lost, check
the thread before sending again.

- **Host offline** — reconnect the daemon. If the host lacks live support,
  upgrade the daemon. No message is queued while the host is unavailable.
- **Provider authentication required** — check the runtime recorded in **Chat details**. For `builtin:pi`, check the selected key, authorization scheme and proxy headers in [Providers](providers.md). For external programs, [configure access in the daemon account](runtimes.md#prepare-a-runtime-for-live-chats).
  A passed runtime check alone cannot establish provider access.
- **Reconnecting** — allow up to a minute for the original daemon to restore
  progress. For **Outcome unknown**, check the workspace and provider records.
  The agent might have acted even if the reply is incomplete.
- **Fresh context** — if the program cannot restore its session, review the pending message and this question. “Start a fresh session with the pending message? The chat’s original instructions still apply if set. Earlier messages won’t be sent.” Choose **Start fresh and send** once, or choose **Cancel** or let the choice expire to leave the message unsent. Older messages stay visible in Chats. With **None**, starting fresh gives the session a new empty directory. With **Host path**, the files in the chosen directory remain available.

After a successful recovery the program continues the existing session. To use the agent’s current instructions instead, start a new conversation.

See [live API operations](management-api.md#run-a-live-turn) to observe the
same chat from another client.

## Find a conversation

On a wide screen, the list sits to the right of the conversation. Search
by title and choose an agent above the list. Use the status filter next to
the agent filter to choose which chats to see.

- **Current** shows unarchived chats where you can send messages.
- **Read-only** shows unarchived chats you can only review in the dashboard.
- **Archived** shows all archived chats, including those you can still write to.

The list shows recent activity first. Your title search and agent filter
stay in place when you switch status. Open a row to read its messages.
Choose **Chats** in the header to return to the filtered list. On a phone,
the thread takes the place of the list. The **Back to chats** arrow beside
the title returns to the same search, agent and status.
Bookmark the open chat's URL to return directly to it.

Choose **Chat details** in the thread header. Use **Copy ID** for the
conversation ID. The panel shows the current or last agent name, source,
access, creation time, message count and original environment. The daemon
name and ID, runtime ID, workspace and revision stay fixed for that chat. Changing the saved workspace makes earlier chats read-only. Start a new chat to use the new choice.

## Rename, archive or restore

Open **Chat actions** (the three dots) on a Web chat's row or beside
**Chat details** in the thread. Telegram threads only offer **Debug** in this menu.

- Choose **Rename**, enter a title and choose **Save title**. An untitled
  chat appears as **New chat** until the first message supplies a title.
  A title you choose before sending takes precedence.
- Choose **Archive** to move the chat out of the default list. You can
  continue sending in a writable archived chat. New messages leave it archived.
- In **Archived**, choose **Unarchive**. Writable chats return to **Current**.
  Locked chats return to **Read-only** with their permissions intact.

## Understand a read-only chat

Changing the agent's environment, deleting the agent or losing its daemon
or runtime permanently closes earlier chats to messages. The thread shows
the first reason in place of the message box. To continue, choose **New chat**
with an available agent. If necessary, [repair the binding](agents.md#repair-an-unavailable-agent)
first. Reusing the same environment cannot unlock earlier history.

Only Web chats accept messages here. For another source, you can inspect
history even if the conversation is active in its own channel.

## Review Telegram decisions

Choose **Read-only** in Chats and open the Telegram thread. Check the bot and route status. Open **Chat details** to inspect the chat ID, topic, senders, queued and steered messages, delivery results and decision sources. Active routes allow Stop, queue removal and manual resume. Retired routes keep their transcript. Send new requests from Telegram.

Check the author and pending request. Review the full operation before choosing an offered permission. Persistent grants and refusals may affect later requests. If context is lost, continue only if the pending message is safe to send with the chat’s original instructions. Decline or stop to avoid starting a new session.

Telegram and management share one choice. The first valid answer wins. Stop and expiry invalidate outstanding choices. **Nobody** and an empty reviewer list leave dashboard and API review available. Refresh if another reviewer answered first.
