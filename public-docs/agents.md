# Configure a gateway agent

An agent pairs a daemon and runtime with a workspace. Several agents can share a runtime. Creating an agent or opening a chat sends no prompt. Each chat has its own context. Live messages may incur provider charges. The built-in runtime has no native file editing tools. External programs can change files with the daemon account’s permissions.

## Choose instructions

Use **Instructions** in **Add agent** or **Configuration → Edit**. Enter multiline text or clear the field. **Append** keeps the program’s default instructions. **Replace** uses your text as the system prompt. On an Append-only runtime, Replace is disabled.

For an unchecked external program, **Check** starts it to determine support. When the runtime lacks system prompt support, the editor explains context delivery. The daemon includes instructions as a separate block with the first message of each new session. Warm turns and restored sessions get no duplicate block.

The chat keeps the instructions it had when created, even if you edit them before the first send. Start a new conversation to use an edit. Changing the built-in runtime’s model or selected key takes effect on the next turn. These changes leave the environment revision and chat access intact.

## Verify instruction delivery

[Open Debug in Chats](chats.md#watch-a-turn-with-debug) before sending.
Choose **Instructions** to compare **Current agent** with **Original chat**.
The gateway samples both when you connect and when it dispatches a turn.
An edit made between samples appears at the next sample.

For example, change **Append** to **Replace** and edit the text after
creating a chat. In that chat, check the original Append text under
**ACP delivery**. For built-in Pi, the assistant request shows the default
prefix, two line breaks and the original instructions. Check whitespace
as well as wording. A separate compaction request summarizes history and
uses its own instructions.

Start a new chat with the same agent to check the edit. Replace appears as
`override` in ACP. **Exact override** means the observed Pi system message
matches the chat text. An external program may instead receive instructions
as the first user context block. Debug cannot show its provider request.

A warm session can reuse earlier setup. If you joined after setup or the
text was omitted, check a later complete request before drawing conclusions.

## Add an agent

1. [Connect a daemon](daemon-setup.md#add-a-daemon-in-the-dashboard) and [add a provider](providers.md) for **Built-in**. For an external program, [configure a runtime](runtimes.md#use-the-dashboard) and [set up provider access](runtimes.md#prepare-a-runtime-for-live-chats) on that host.
2. Open [Agents](http://127.0.0.1:8080/#/agents) and choose **Add agent**.
3. Enter an **Agent name**. Choose the **Daemon** by name and status,
   then choose its **Runtime**. Changing the daemon clears the previous selection.
4. Leave **Workspace** set to **None** for a separate temporary directory per session. To use an existing directory, choose **Host path** and enter its absolute path on the daemon, such as `/srv/app`. Both choices work with every runtime. Gateway checks the path syntax and reads the runtime list. Saving never opens the directory or starts the program.
5. For **Built-in**, make sure you trust the selected daemon. It receives credentials to list models before you save. Choose a **Provider** and a **Key** if required, then select a chat model from **Model**. For a missing model or unavailable list, choose **Enter ID manually**. [Check model access or retry](providers.md#choose-a-model).
6. Choose **Create agent**. If names repeat, the list numbers them before
   filtering. Check the daemon and runtime in the row. To see the workspace,
   open the agent and choose **Configuration**.
   Select the **New chat** icon (a speech bubble with a plus sign) to
   start a Web chat. Select the chat count to browse this agent's history.
   The count includes read-only and archived chats.

If the host is offline, reconnect it before creating a binding. If it
cannot list runtimes, [check the versions and proxy](daemon-setup.md#start-the-gateway).
Use the filters above the list to check readiness. Search by name, ID, daemon,
runtime or workspace. Select **All** to clear the readiness filter.

- **Ready** means the agent has a valid binding and the daemon reports online.
- **Not ready** means the gateway has no online report for the daemon.
  You can still create chats. Reconnect the host before sending messages.
- **Error** means the agent lost its daemon or runtime. [Repair the binding](#repair-an-unavailable-agent) to start new chats.

In the table or the agent's header, hover over **Not ready** or **Error**,
focus the status with Tab or tap it to see the cause and next step.
Check ACP compatibility separately under [Configured runtimes](runtimes.md#interpret-a-check).

## Open an agent

In **Agents**, select a name or click the icon, environment, **Ready** status or blank
space in its row. The chat count opens the agent's history. **New chat**,
**Edit agent** and **Delete agent** act directly on that agent.

If several agents share a name and
environment, search by agent ID or check the ID in the agent page URL.
**Gateways** opens first. Choose **Connect** there to add a Telegram bot.
Use **Integrations** for [MCP tools](mcp.md). Select the chat count in the header
to open Chats filtered to this agent. Opening the agent doesn't start a
chat or change access.

Select **Agents** in the header to return to the list.

Under **Configuration**, **Basics** shows the name, daemon, runtime and
workspace. A saved host directory appears as its full path. **None** means the
agent uses a temporary directory. You can bookmark any tab or a particular
bot's settings.

A warning triangle marks a problem with the daemon or runtime. Hover over
the triangle, focus it with Tab or tap it for details. If only the daemon
is offline, reconnect it. The runtime binding stays in place.

## Change the built-in runtime’s model

Under **Configuration**, check the provider and key beneath the model ID, then choose **Edit**. Opening the form shows the saved ID without contacting the provider. Choose **Refresh models** to load the list. Select a model or use **Enter ID manually**. **Choose from list** returns to the selector and keeps your current ID.

Changing providers clears both the key and model. Changing only the key reloads the list and keeps the model ID. Check that the new key can use it. **Save changes** applies the selection to the next turn and keeps existing chats writable.

## Rename or change the environment

Choose **Edit** on **Configuration** or **Edit agent** in the table. To rename, change **Agent name** and choose
**Save changes**. This works offline and updates the displayed name across
all chats without changing titles, permissions or bot connections.

**Changing the daemon, runtime or workspace permanently locks earlier chats**,
including archived chats. This applies when switching between **None** and **Host path** or editing the path. Returning to the original settings cannot reopen
them. Choose **Change environment**, edit the fields and review the number
of affected chats. Choose **Cancel** to discard changes or **Save changes**
to commit them. The gateway cancels pending choices and asks the original
host to stop active work. Check for changes the program already made.
Start a new chat for the new environment.

## Repair an unavailable agent

Deleting a daemon or [losing a runtime](runtimes.md#recover-after-removal)
makes affected agents unavailable. A temporary disconnect or a key change
leaves chat access intact.

1. Filter **Agents** by **Error**. Inspect the error in the row, then
   select the agent's name.
2. Open **Configuration**. In **Basics**, choose **Edit**, then **Rebind**.
3. If the daemon was deleted, select a connected daemon and one of
   its runtimes. If the runtime was removed, you can keep the daemon
   and select a runtime on it. Review the workspace even if you recreated
   the same runtime ID.
4. Choose **Rebind agent**, then **New chat**. Earlier chats remain read-only
   with their original environment details.

## Delete an agent

Deleting an agent removes it from new chat choices. Its history stays in
**Chats** under its last name. All its chats become permanently read-only. Other agents sharing the runtime keep their
settings and permissions. Telegram assignments stay reserved. To release
them later, follow the **Deleted agent** link on the bot's **Agents** tab
and review the effects of **Disconnect**.

Choose **Delete agent** in the header or on the row. Check the name, ID and how many chats will become read-only. Choose **Cancel** to keep the agent or **Delete agent** to confirm.
Open **Chats** and select **Read-only** or **Archived** to review the retained history.

See [Run and review chats](chats.md) for message permissions, original
environment details and restoring an archived conversation.

## Connect tools

Open the agent's **Integrations** tab and choose **Connect**. If no server is
available, follow **Add an MCP server** to [register a server and load its tools](mcp.md#register-and-check-a-server).
Return to the agent and choose **Integrations > Connect**.

Select a saved server and review each tool. Tools start **Disabled**. Choose
**Ask** to review each call or **Allow** to permit calls without Gateway review.
Choose **Save**.

The counts under each server name show how many tools have each access level.
Choose **Edit access** to change them. Select the server name to open
**Configure**. **Disconnect** removes this agent’s access without locking chats
or changing another agent’s choices.

## Route Telegram requests

[Register the first bot](telegram.md#connect-a-bot) with its token.
Open the agent's **Gateways** tab and choose **Connect > Telegram bot**.
Select an existing bot or choose [Create managed bot](telegram.md#create-a-managed-bot).
You can use a ready manager even if it already serves this agent. Check the
bot and creator IDs before choosing **Register bot**. If the agent becomes
unavailable, the registered bot stays idle under **Gateways > Telegram**.

Check the selected username and choose **Connect**. The connection starts
disabled with no grants. In **Settings**,
choose users, groups and topics from the [shared directory](telegram.md#save-users-groups-and-topics).
You can select a user saved through a different bot without asking them
to repeat the setup command. If names match, use **Add user** to verify the person in Telegram.

If a topic is missing, select the group and open **Choose topic**.
Choose **Add topic**, send the displayed command in that topic and choose
**Check for match**. Verify the group and topic, then choose **Save topic**.
The topic is selected in your draft. Set its audience and choose **Save settings**.
Choose **Check readiness**, then turn on the switch beside the bot name.
Review the audience and topic exceptions and choose **Confirm**. The switch
shows the saved value until the change succeeds. **Cancel** keeps it unchanged.
Turning it off stops active work and discards queued requests after confirmation.

On a bot's **Agents** tab, select the agent's name to return to this connection.
A **Ready** agent can have a disabled connection. The bot may still poll for
other agents. The separate **Bot Management Mode** switch on **Configure**
controls [managed bot registration](telegram.md#create-a-managed-bot).

If Telegram reports a different user for a managed bot, the gateway pauses
all of that bot's connections. For example, a bot that also manages other
bots can [synchronize its token](telegram.md#maintain-managed-bots) and
resume management while its Developer connection stays paused. The reported
user gains no access. Verify the identity and review the audience and
assignments before switching each intended connection back on and confirming.

For example, give Anna private access to Developer. All her private topics
reach Developer, each with a separate history. Give Developer **All topics**
in Engineering and assign Reviews to Reviewer for Anna alone. Other members
can still use Developer in Builds if the group allows them. They cannot
reach either agent in Reviews. Disabling Reviewer or deleting its agent
keeps Reviews reserved until you change the assignment.

Changing the target retires the old conversation, invalidates decisions and discards waiting work. You can still read its history in Chats. Switching back creates a new conversation.
