# Guides

These guides describe the proposed Telegram interface. If you're starting
your first conversation, see the [quickstart](quickstart.md).

## Resume a conversation

1. Send `/sessions` in the main chat.
2. Choose the agent and the conversation you want to continue.
3. Check the conversation history in the topic before sending your reply.

Your message continues the selected conversation with its earlier context.

## Review a pending request

An agent may ask for permission before it takes an action. Anyone with
[access to that agent](access.md) can respond, so check that the request
is still open.

1. Send `/pending` to find unanswered requests.
2. Check which agent is asking and what it wants to do.
3. Choose **Allow** to approve the action or **Deny** to refuse it.

Once the decision is recorded, the request should leave the pending list.
