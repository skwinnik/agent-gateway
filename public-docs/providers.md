# Connect the built-in runtime to a model provider

Choose an OpenAI-compatible Chat Completions endpoint reachable **from the daemon**. The daemon sends the chat and its instructions directly to that endpoint. Gateway does not need network access to the model endpoint. The provider may charge for each request. Use a daemon you trust with the selected credentials.

## Add a provider

In **Providers**, select **Add provider**. Enter a **Name** and **Base URL**, such as `https://example.org/v1`. Use the base path only. The daemon appends `/models` to list models and the built-in runtime appends `/chat/completions` for chat requests. Leave out user information, query parameters and fragments. Use HTTPS for remote traffic. For a local server, remember that localhost inside a container refers to that container.

Choose the authentication scheme your endpoint expects.

| Authentication | What the daemon sends                                                           |
| -------------- | ------------------------------------------------------------------------------- |
| Bearer         | The selected key after `Bearer ` in `Authorization`                             |
| X-API-Key      | The selected key in `X-API-Key`                                                 |
| Custom header  | The literal prefix, if any, followed by the selected key in the header you name |
| No key         | No generated key header                                                         |

When adding or editing a provider, choose **Add header** below the authentication
fields. Each new row appears above the button. For a reverse proxy, for example,
use a custom `X-Model-Key` with prefix `Token ` for the model and a separate
`Authorization` value for the proxy. Include any required space at the end of
the prefix.

Header names must be distinct even when capitalization differs. Routing and
message framing headers such as `Host` and `Content-Length` are reserved.
Select **Save**. Check the authentication scheme and the additional header
names separately on the provider card.

## Choose a model

Use a daemon you trust. When you select a provider and any required key in **Add agent** or **Edit agent**, Gateway sends the selected credentials and additional headers to that daemon. This happens before you save, even if you later cancel. With **No key**, the daemon requests the list as soon as you choose the provider.

Choose a model that supports Chat Completions. A provider can list other kinds of models too. Loading the list sends no chat message. Keys on the same provider may return different lists.

- Choose **Refresh models** to update the list, including after rotating a key. The current ID stays selected even if the new list omits it.
- If the request fails, check the key, extra headers and endpoint access from the daemon. Choose **Retry**. For an older daemon, [check the versions and proxy](daemon-setup.md#start-the-gateway).
- If the provider has no list, returns no models or omits your model, choose **Enter ID manually**. Enter the exact **Model ID**. You can save it without a successful lookup.

## Use two keys

1. On the provider card, select **Add key**. Enter **Work** in **Name**, enter the **Secret** and save. Repeat for **Personal**. You cannot view a saved secret.
2. In **Agents**, [add two agents using **Built-in**](agents.md#add-an-agent) with the same provider. Select **Work** for the first agent and **Personal** for the second. For each agent, choose a chat model from the list for that key.
3. Check the saved selection under **Model** in **Configuration**. Start a chat with each agent and send a short message. Check both requests in the provider’s usage records.

To rotate Work, select the pencil beside **Work**, enter a **New secret** and save. All agents using Work pick it up on their next turn. Personal stays unchanged. A running turn finishes with its original settings.

To change only one agent, select a different key in its configuration. Reassign dependent agents before removing a key or provider or switching between key and no-key authentication.

## Protect and restore credentials

Saved key and header values are write-only. Leave a saved value unchanged to keep it. Changing the endpoint requires fresh values for every retained header and key. If you have different credentials for a new endpoint, you can also create a separate provider and move agents individually.

Stop Gateway before backing up its data directory. Keep the matching `providers.key` alongside the database in a protected backup. Preserve `telegram.key` too if present. To recover, stop Gateway, restore the matching files as the service account with owner-only access, then restart. Verify a new turn with **Built-in**. Losing the matching key prevents decryption. Keep the database intact while locating the backup.

See the [management API examples](management-api.md#configure-the-built-in-runtime-and-rotate-a-key) for scripted setup.
