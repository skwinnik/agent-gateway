# Test and review chats

Open [Chats](http://127.0.0.1:8080/#/chats) to review history or test a
[gateway agent](agents.md). **Demo replies are simulated.** The gateway
stores messages and workspace paths, and anyone with management access can
read them. Use sample text without secrets.

## Start a Web chat

1. Choose **New chat**. Select an available agent and check the daemon ID,
   runtime and workspace. If none are available, [add or repair an agent](agents.md).
2. Choose **Start chat**. Each chat has a separate history, even for the same
   agent. The gateway assigns **Web** as its source.
3. Type a message. Use Shift+Enter for a line break and Enter or **Send message**
   to submit. The gateway saves your message and the complete simulated reply
   together, then displays the reply progressively. No program or model runs.

You can also select the **New chat** icon on an available agent's row.
A temporary disconnect does not prevent demo messages. If a send fails or
you lose the reply, reopen the chat and check the latest messages before
sending again.

## Find a conversation

Use the status filter next to the agent filter to choose which chats to see.

- **Current** shows unarchived chats where you can send messages.
- **Read-only** shows unarchived chats you can only review in the dashboard.
- **Archived** shows all archived chats, including those you can still write to.

The list shows recent activity first. Your title search and agent filter
stay in place when you switch status. Open a row to read its messages.
On a small screen, use **Back to chats** to return to the filtered list.
Bookmark the open chat's URL to return directly to it.

Choose **Chat details** in the thread header. Use **Copy ID** for the
conversation ID. The panel shows the current or last agent name, source,
access, creation time, message count and original environment. The daemon
name and ID, runtime ID, workspace and revision stay fixed for that chat.

## Rename, archive or restore

Open **Chat actions** (the three dots) on a Web chat's row or in its header.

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
