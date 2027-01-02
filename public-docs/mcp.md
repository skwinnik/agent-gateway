# Share MCP tools across agents

Save a remote Streamable HTTP server once, then choose which tools each agent can use.
Every connected agent uses the same upstream account. Give that account only the permissions
it needs. Review who can message each agent and who can approve requests in [Telegram](telegram.md).

## Protect the connection

Gateway contacts the server from its own network. Only add endpoints you trust.
Restrict outbound traffic to approved destinations, including on internal networks.
Keep [management access](management-api.md) private. Anyone with access can change
destinations and grant access to connected services.

Use HTTPS for credentials. Back up the database and its matching `mcp.key` from the
Gateway data directory. Gateway creates this owner-only file on the first secret write.
Protect the key separately from the database. If it goes missing, restore the matching
key before retrying. Provider and Telegram keys cannot unlock MCP credentials.

## Register and check a server

1. Open **Integrations > MCP**, choose **Add server** and enter a name and a full HTTP or HTTPS endpoint without embedded credentials,
   query parameters or a fragment. Follow the [management example](management-api.md#connect-an-mcp-server).
2. Choose **None** for no generated authorization, **Bearer token** for a shared token
   or **Custom headers** for one or more headers. Use **Add header** below the last
   row for each additional header. Values are literal. **OAuth** is disabled.
3. Choose **Save**. Under **Configure > Basics**, review the server URL,
   authentication method and header names. Choose **Check** in the server header.
   A check leaves the saved tool list unchanged.
4. Choose **Refresh tools** to save the available tools. Review their names and
   descriptions. Neither checking nor refreshing runs a tool.

The **Status** column and the badge beside the server name show the latest
check result, **Passed** or **Failed**. **Unchecked** means there is no result
yet. You can choose **Check** from either server tab.

**Tools** shows the saved count. A dash means no list has been loaded. Zero
means the server returned an empty list.

A warning icon beside the count means the saved list may be out of date.
Open the server and choose **Refresh tools** on **Configure**. The previous
tool choices still apply until you refresh successfully.

If a check fails, follow the guidance under the server header and choose
**Retry**. For a failed refresh, use **Retry** under **Tools** on **Configure**.

## Choose access

1. Under **Agents**, select an agent. Open **Integrations**, choose **Connect**
   and select a server. Each agent can connect to that server once.
2. Search by tool name or description. Use **Set access** to apply one choice to
   the displayed count. Hidden tools keep their settings. Override individual
   choices as needed. Clear search to check the full list.
3. Choose **Save** or **Cancel**. If settings changed elsewhere, review your
   draft before choosing **Reload**, then apply your changes to the latest list.
4. Use **Edit access** to change existing choices. Lowering access applies to
   the next call, even in a running chat. Start a new chat if a running program
   still uses a cached list and cannot find a newly enabled tool.

| Access   | Effect                                                         |
| -------- | -------------------------------------------------------------- |
| Disabled | Hide the tool and deny calls, including from an older session. |
| Ask      | Require a separate decision for each call.                     |
| Allow    | Let the agent invoke the tool without Gateway review.          |

A connection can have every tool disabled. New, changed and reintroduced tools
start disabled. A trusted service can still change its behavior without changing
the published definition. Review write access carefully.

## Rotate credentials or remove access

Open the server from **Integrations > MCP** and choose **Agents** to see who
uses it. Select a name to open that agent's **Integrations** tab. Choose
**Edit access** beside the server to review its tool choices.

Rotating a secret at the same URL preserves those choices. Changing the URL
requires fresh credentials and clears the catalog and access levels. After a
URL change, refresh the tools and review access for each agent.

Open **Configure** and choose **Edit** in **Basics** to replace shared credentials. Leave an unchanged
secret field blank to keep it at the same URL and authentication mode. Enter
fresh values when switching modes or destinations.

Choose **Disconnect** on one agent to revoke its access. To remove the server
for everyone, select the trash icon in the server header, check the affected
agents and choose **Delete server**. Both actions preserve chat history. Neither can undo
work already sent to a service.

## Verify a Built-in chat

Choose a model with streamed tool calling and enable a read-only tool with
**Ask**. Start a new Web chat and request a specific lookup. Check the
[review](chats.md#review-a-tool-or-stop-work), reject it once, then request
another lookup. Verify the second request separately. Check the result in
the service. A text answer alone does not confirm the tool ran.

If you see only text, check the selected model, proxy support for streaming
tool calls and the agent's saved access. A runtime check tests initialization
only. A single Built-in prompt can make up to eight model requests for the
answer. If it reaches the limit, check completed actions before continuing.

The model provider receives enabled tool definitions and may receive arguments
and results again with conversation history or a summary request. Treat results
as untrusted input. Keep private data out of tools that serve group chats.
The daemon stores exchanges in private session files. Keep them protected
and use a compatible daemon to reopen chats with tool history.
