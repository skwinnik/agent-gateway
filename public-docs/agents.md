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

## Open an agent

Select the agent's name in **Agents**. Check the ID in the header when names
repeat. **Integrations** opens first. Choose a recent chat to read it, or
**View all chats** to open Chats filtered to this agent. Opening the agent
doesn't start a chat or change access.

Choose **Configuration** to check the name and ID under **Basics** and
the daemon, runtime and workspace under **Environment**. You can bookmark
either tab or a particular bot's settings.

## Rename or change the environment

Choose **Edit** on **Configuration** or **Edit agent** in the table. To rename, change **Agent name** and choose
**Save changes**. This works offline and updates the displayed name across
all chats without changing titles, permissions or bot connections.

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

1. Filter **Agents** by **Unavailable**. Open the agent and choose **Configuration** then **Repair environment**.
2. Choose **Rebind**. Select a connected daemon, a configured runtime and
   the workspace. Review all three even if you recreated the same runtime ID.
3. Choose **Rebind agent**, then **New chat**. Earlier chats remain read-only
   with their original environment details.

## Delete an agent

Deletion keeps chat history under the agent's last name and permanently
closes its chats to messages. Other agents sharing the runtime keep their
settings and permissions. Telegram assignments stay reserved. To release
them later, follow the deleted agent's ID under **Connected agents** on
the bot page and review the effects of **Disconnect**.

Choose **Delete agent** in the header or on the row. Check the name, ID and affected chat
count. Choose **Cancel** to keep the agent or **Delete agent** to confirm.
Open **Chats** and select **Read-only** or **Archived** to review the retained history.

See [Run and review chats](chats.md) for message permissions, original
environment details and restoring an archived conversation.

## Route Telegram requests

Register each [Telegram bot](telegram.md#connect-a-bot) once with its token.
Open the agent's **Integrations** tab, choose **Connect bot** and select
the verified username and numeric ID. Choose **Connect**. In **Settings**,
choose users, groups and topics from the [shared directory](telegram.md#save-users-groups-and-topics).
You can select a user saved through a different bot without asking them
to repeat the setup command. Check the ID when names match.

If a topic is missing, select the group and open **Choose topic**.
Choose **Add topic**, send the displayed command in that topic and choose
**Check for match**. Verify the group and topic, then choose **Save topic**.
The topic is selected in your draft. Set its audience and choose **Save settings**.
Choose **Check readiness**, then **Enable** on the connection. Review the
audience and topic exceptions before confirming. Each connection has its
own permissions.

For example, give Anna private access to Developer. All her private topics
reach Developer, each with a separate history. Give Developer **All topics**
in Engineering and assign Reviews to Reviewer for Anna alone. Other members
can still use Developer in Builds if the group allows them. They cannot
reach either agent in Reviews. Disabling Reviewer or deleting its agent
keeps Reviews reserved until you change the assignment.

Changing the target retires the old conversation, invalidates decisions and discards waiting work. You can still read its history in Chats. Switching back creates a new conversation.
