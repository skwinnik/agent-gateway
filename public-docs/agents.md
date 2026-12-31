# Configure a gateway agent

An agent gives a name to a daemon, one of its configured runtimes and an
absolute workspace path on that host. Several agents can share a runtime.
Each chat has its own context. Creating an agent or opening a chat sends no
prompt. A live message can change files and consume paid provider resources.
[Set up provider access](runtimes.md#prepare-a-runtime-for-live-chats) on the host.

## Add an agent

1. [Connect a daemon](daemon-setup.md#add-a-daemon-in-the-dashboard) and
   [configure a runtime](runtimes.md#use-the-dashboard) on that host.
2. Open [Agents](http://127.0.0.1:8080/#/agents) and choose **Add agent**.
3. Enter an **Agent name**. Select the **Daemon** by ID, then choose its
   **Runtime**. Changing the daemon clears the previous selection.
4. Enter an absolute **Workspace** such as `/srv/app`. The gateway checks
   path syntax and reads the runtime list. It never opens the directory,
   checks the program or launches it when saving an agent.
5. Choose **Create agent**. Find the new row by ID if names repeat.
   Select the **New chat** icon (a speech bubble with a plus sign) to
   start a Web chat. Select the chat count to browse this agent's history.
   The count includes read-only and archived chats.

If the host is offline, reconnect it before creating a binding. If it
cannot list runtimes, [check the versions and proxy](daemon-setup.md#start-the-gateway).
A failed compatibility check alone leaves the agent available.

## Rename or change the environment

Choose **Edit agent**. To rename, change **Agent name** and choose
**Save changes**. This works offline and updates the displayed name across
all chats without changing titles or permissions.

**Changing the daemon, runtime or workspace permanently locks earlier chats**,
including archived chats. Returning to the original settings cannot reopen
them. Choose **Change environment**, edit the fields and review the number
of affected chats. Choose **Cancel** to discard changes or **Save changes**
to commit them. The gateway cancels pending choices and asks the original
host to stop active work. Check for changes the program already made.
Start a new chat for the new environment.

## Repair an unavailable agent

Deleting a daemon or [losing a runtime](runtimes.md#recover-after-removal)
makes affected agents unavailable. A temporary disconnect or a key change
leaves chat access intact.

1. Filter **Agents** by **Unavailable** and choose **Edit agent**.
2. Choose **Rebind**. Select a connected daemon, a configured runtime and
   the workspace. Review all three even if you recreated the same runtime ID.
3. Choose **Rebind agent**, then **New chat**. Earlier chats remain read-only
   with their original environment details.

## Delete an agent

Deletion keeps chat history under the agent's last name and permanently
closes its chats to messages. Other agents sharing the runtime keep their
settings and permissions.

Choose **Delete agent** on the row. Check the name, ID and affected chat
count. Choose **Cancel** to keep the agent or **Delete agent** to confirm.
Open **Chats** and select **Read-only** or **Archived** to review the retained history.

See [Run and review chats](chats.md) for message permissions, original
environment details and restoring an archived conversation.

## Route Telegram requests

Choose a default agent for each [Telegram bot](telegram.md). Private chats always use it. A group can select another agent, and a topic can replace that selection. For example, move Reviews to Reviewer while Builds keeps Developer. Reviews starts fresh on its next request. Builds keeps its history. If Reviewer becomes unavailable, Reviews waits for repair without sending requests to Developer.

Changing the target retires the old conversation, invalidates decisions and discards waiting work. You can still read its history in Chats. Switching back creates a new conversation.
