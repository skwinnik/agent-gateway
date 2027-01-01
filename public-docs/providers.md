# Connect Pi to a model provider

Choose an OpenAI-compatible Chat Completions endpoint reachable **from the daemon**. The daemon sends the chat and its instructions directly to that endpoint. Gateway does not need network access to the model endpoint. The provider may charge for each request. Use a daemon you trust with the selected credentials.

## Add a provider

In **Providers**, select **Add provider**. Enter a **Name** and **Base URL**, such as `https://example.org/v1`. Pi appends `/chat/completions`. Leave out user information, query parameters and fragments. Use HTTPS for remote traffic. For a local server, remember that localhost inside a container refers to that container.

Choose the authentication scheme your endpoint expects.

| Authentication | What the daemon sends                                                           |
| -------------- | ------------------------------------------------------------------------------- |
| Bearer         | The selected key after `Bearer ` in `Authorization`                             |
| X-API-Key      | The selected key in `X-API-Key`                                                 |
| Custom header  | The literal prefix, if any, followed by the selected key in the header you name |
| No key         | No generated key header                                                         |

Use **Add header** for a reverse proxy. For example, use a custom `X-Model-Key` with prefix `Token ` for the model and a separate `Authorization` value for the proxy. Include any required space at the end of the prefix. Header names must be distinct even when capitalization differs. Routing and message framing headers such as `Host` and `Content-Length` are reserved. Select **Save**.

## Use two keys

1. On the provider card, select **Add key**. Enter **Work** in **Name**, enter the **Secret** and save. Repeat for **Personal**. You cannot view a saved secret.
2. In **Agents**, choose Pi and the same provider for both agents. Select Work for the first agent and Personal for the second. Enter each model ID exactly as the provider lists it.
3. Check the saved selection under **Model** in **Configuration**. Start a chat with each agent and send a short message. Check both requests in the provider’s usage records.

To rotate Work, select the pencil beside **Work**, enter a **New secret** and save. All agents using Work pick it up on their next turn. Personal stays unchanged. A running turn finishes with its original settings.

To change only one agent, select a different key in its configuration. Reassign dependent agents before removing a key or provider or switching between key and no-key authentication.

## Protect and restore credentials

Saved key and header values are write-only. Leave a saved value unchanged to keep it. Changing the endpoint requires fresh values for every retained header and key. If you have different credentials for a new endpoint, you can also create a separate provider and move agents individually.

Stop Gateway before backing up its data directory. Keep the matching `providers.key` alongside the database in a protected backup. Preserve `telegram.key` too if present. To recover, stop Gateway, restore the matching files as the service account with owner-only access, then restart. Verify a new Pi turn. Losing the matching key prevents decryption. Keep the database intact while locating the backup.

See the [management API examples](management-api.md#configure-pi-and-rotate-a-key) for scripted setup.
