# Agent Gateway overview

Connect a macOS or Linux host to a gateway over an outbound secure WebSocket.
The gateway tracks each host by a stable daemon ID and shows whether it is online.

[Choose a release](releases.md) to run a matching gateway and daemon from
npm or Docker Hub.

[Add your first daemon in the dashboard](daemon-setup.md#add-a-daemon-in-the-dashboard)
or [manage daemons over HTTP](management-api.md). Both show live connection
changes. Keep management access private. Anyone who can reach the dashboard
or API can read chat history and workspace paths, create and permanently delete daemons and run software as connected daemon accounts
without a login.

[Transfer settings from an earlier canary](runtimes.md#transfer-settings-from-a-canary-build)
before adding runtimes on a previously configured host.

## Start with the built-in runtime

Each upgraded daemon includes a runtime called **Built-in**. After the daemon connects, [add a provider](providers.md) with a Chat Completions base URL and a named key if required. Choose a trusted daemon because it receives credentials when it loads models, even before you save.

1. Choose **Agents → Add agent**, name the agent and select the daemon and **Built-in**. Leave **Workspace** set to **None**.
2. Select the provider and a key if required. Choose a chat model from **Model**. If the list is unavailable, choose **Enter ID manually** and supply a known ID.
3. Choose **Create agent**. In the agent’s row, choose **New chat** and send a short question.

The daemon contacts the endpoint directly. The built-in runtime has no native file editing tools.

## Use an external runtime

A **runtime** saves how a daemon starts an ACP program. You can save several
runtimes for the same program with different arguments and environment settings.

[Configure runtimes on a host](runtimes.md) before enrollment or
[use the dashboard](runtimes.md#use-the-dashboard) after the host connects.
On **Daemons**, select a host row to open **Daemon details**. Hover over a
result in **Status**, focus it or press and hold to read the result. **Refresh**
reads the list without launching programs. Clicking or tapping the status
runs a check. Use the pencil to edit a runtime or the trash icon to review removal.
You can also [manage runtimes over HTTP](management-api.md#manage-runtimes-on-one-connected-host).
A successful check confirms ACP v1 compatibility. The daemon closes the
program without opening a session or checking provider access.

[Configure an agent](agents.md) to use the runtime on that host. Leave **Workspace** set to **None** or select **Host path** and enter an existing directory such as `/srv/app`. These choices also work with the built-in runtime.
Open [Agents](http://127.0.0.1:8080/#/agents) and select an agent by name or click its row.
Use **Gateways** to manage Telegram connections and **Configuration** to
manage the environment. Register a server under **Integrations > MCP**, then
use the agent’s **Integrations** tab to [choose its tools](mcp.md).
Both built-in and external runtimes can change data through enabled tools. Select the chat count to see the agent's history.
Choose **New chat** for an independent Web chat. **Sending now runs the configured program on the host.**
External programs can change files. Both kinds of runtime can incur provider charges. Back up the stopped gateway's database and matching `providers.key`, `mcp.key` and `telegram.key` files if present before upgrading. Upgrade the dashboard and gateway together, then
upgrade daemons for live sends. Older daemons can still connect.

[Delete a daemon from the gateway](daemon-setup.md#delete-a-daemon-from-the-gateway)
to retire a host or discard a pending registration. To keep the ID for
later use, [revoke access](daemon-setup.md#check-or-restore-access).

[Set up a daemon](daemon-setup.md) to try it in a terminal, run it in a
container or install a background service. The macOS LaunchAgent starts
at desktop login without sudo. The Linux systemd service starts at boot.

[Review chats](chats.md) to inspect original environments, review tool requests,
manage interruptions and find earlier Demo replies.

## Navigate the dashboard

Choose **Toggle sidebar** to switch between labels and icons without leaving
the current page. On a phone, the same button opens a drawer. Choose a page
to close it, or press Escape to stay where you are.

Select a parent in the header to return to its list. For example, **Chats**
takes you back to the filtered list from a conversation. **Agent Gateway**
opens **Daemons**. The number beside **Daemons** or **Agents** counts all
records, even when a filter hides some rows.

The badge at the right of the header shows the gateway connection.
It reads **Connecting**, **Online** or **Reconnecting**. On a phone, only
the dot is visible. A screen reader still announces the status.

Check **Status** in the daemon or agent list for the state of each resource. While the
gateway reconnects, the list can still show the last known state of each host.

## Connect Telegram

Under **Gateways > Telegram**, choose **Add bot > Add by token** to
[register your first bot](telegram.md#connect-a-bot). Once you have a
[ready manager](telegram.md#create-a-managed-bot), you can also choose
**Add bot > Create managed bot**. Review the bot and creator IDs before registering. Neither registration method grants access.

On the [bot list](telegram.md#read-the-bot-table), **Status** counts hidden
rows needing attention when you collapse a manager. Hover over, focus or tap
a diagnostic label in **Status** or **Management** to see the reason.

Before you create an agent, you can [save users, groups and topics](telegram.md#save-users-groups-and-topics)
under **Gateways > Telegram > Users & Groups**. Each entry is available to
every bot on this gateway. Saving an entry grants no access.

Open the agent's **Gateways** tab, choose **Connect > Telegram bot**, select the bot and choose **Connect**. In **Settings**,
pick saved entries from the lists or add a missing one from the same dropdown.
Set access and approval rights for this connection and choose **Save settings**.
Check readiness and turn on the switch beside the bot name. Review the
audience and topic exceptions, then choose **Confirm**. The switch keeps
its saved position until the change succeeds.

Open a bot's **Agents** tab and select an agent's name to return to that connection.
A **Ready** agent can have its connection off while the bot polls for other
agents. On **Configure**, the **Bot Management Mode** switch controls
management of other bots. Review its token permissions before confirming.
Wait for management to show **Ready** before creating a managed bot.

If you're [upgrading from a default agent](telegram.md#upgrade-from-a-default-agent),
back up the stopped database and its matching key separately before upgrading.

People in a group topic share history and can stop each other's requests. A topic assigned to a different agent stays reserved even if that connection is disabled.

In [Chats](chats.md), choose **Read-only** to inspect live Telegram conversations and act on pending decisions.
