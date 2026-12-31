# Design

## Context

See [the proposal](proposal.md) for the operator problem. The gateway currently stores one JSON policy per bot in `telegramBots.data`. The dashboard, client, OpenAPI and server share strict schemas. `telegram/policy.ts` resolves each field independently, including the agent. A topic can therefore change agents while keeping the parent group's audience and reviewers. Private chats always use the default agent.

The bot owns the reader, encrypted token, cursor and update receipts. The first connection-based format also stored a bot-wide switch and activation time. That switch can block every configured connection even after an operator enables one. Active history is unique by bot, chat and actual topic. Routes retain the agent and conversation snapshot.

## Goals / Non-Goals

**Goals**

- Use one source of truth for assignment conflicts, dashboard previews and runtime decisions, including after a restart.
- Apply changes that affect several owners as a single transaction. Keep unaffected sessions and approvals usable.
- Convert every valid stored policy before polling without contacting Telegram, launching a runtime or opening credentials.

**Non-Goals**

- No agent switching by command, per-private-topic assignments, message fan-out or fallback to another eligible agent.
- No changes to agent environments, the Web composer, the daemon, ACP, or the public conversation and audit shapes.
- No general channel framework or parallel public Telegram API versions.

## Decisions

### 1. Store the policy on the bot and agent pair

Use the existing bot row as the transaction boundary. Replace its old `settings` field with a collection of independent connections. The pair `(botId, agentId)` is the configuration identity. A rename keeps it intact. Reconnecting after removal starts with a new empty policy. Deletion or loss of the agent leaves the existing assignment visible and blocked until the operator explicitly changes it. The table describes internal storage. Project separate account and connection records for HTTP.

| Owner               | Fields                                                                                                      |
| ------------------- | ----------------------------------------------------------------------------------------------------------- |
| Bot                 | Identity, revision, polling status, diagnostic, connections                                                 |
| Connection          | Agent ID, enabled, settings                                                                                 |
| Connection settings | Busy mode, steering triggers and audience, reviewers, private rule, group rules                             |
| Private rule        | Enabled, allowed user IDs, optional busy and reviewer overrides                                             |
| Group rule          | Chat ID, all or selected topic scope, audience, response mode, optional behavior overrides, explicit topics |
| Explicit topic      | Topic ID or General, optional group field overrides                                                         |

Keep the credential, generation and cursor in their current protected storage. Keep connection activation times internal. Use a storage schema version distinct from the edit revision. Exclude internal fields from public records. Preserve existing defaults and omitted overrides, including the difference between inherit and an explicit empty selection. An agent-wide policy would couple bots. A second table for every rule would duplicate the nested schema and require reconstructing it for each snapshot.

### 2. Resolve ownership before authorization

Build three lookup maps from the complete bot snapshot, including disabled connections and unavailable agents. Insert every listed private user even when private chats are off. Insert group defaults only for `topicScope: "all"`. Insert every listed topic, including overrides on the All topics connection itself. Duplicate keys in the same map are conflicts. A group appearing in several connections is valid.

```text
Private   --> user ID ------------------------------> connection
Group     --> (chat ID, actual topic) --> exact ----> connection
                                    |
                                    +--> missing --> All topics for chat
```

Use the existing Telegram normalization for private threads, General and the threadless root. A non-forum group uses only the group default. Ignore ambiguous input. Never treat a reply chain as a topic. For a selected topic, read its parent fields only from the same connection. Selecting the first _eligible_ agent would let an access denial expose a different workspace.

| Location on one bot                   | Assignment          | Result                                             |
| ------------------------------------- | ------------------- | -------------------------------------------------- |
| Anna, any private thread              | Developer           | Each thread has separate context                   |
| Boris, private                        | DevOps              | No access to Developer in private                  |
| Team, All topics                      | Developer, everyone | Includes future unassigned topics                  |
| Team, General                         | Reviewer            | Only Reviewer's rules apply                        |
| Team, Production                      | DevOps, Anna only   | Boris gets no response even if he mentions the bot |
| Team, Production with DevOps disabled | Still DevOps        | Blocked until enabled, moved or released           |

Use the same pure resolver in bot validation, the settings editor, readiness and all runtime checks. After selecting the owner, check whether its connection is enabled, then apply private chat settings where relevant, sender access, addressing, busy behavior and review rights. Preserve command and active-request exceptions. A group review opened in private uses the originating group route and current membership. Only ordinary private input uses the private assignment.

### 3. Address connections by agent and serialize writes by bot

Apply the [v1 exception](specs/system/gateway-management-api/spec.md) to the [Telegram contract](specs/system/telegram-management-api/spec.md). The operator chooses an agent first, so the connection resource lives under that agent. All connections to a bot compete for the same assignments. Keep a single bot revision for optimistic concurrency, independent of the agent's environment revision.

| Resource under `/api/v1`                         | Responsibility                                                                                                                          |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| `/gateways/telegram/bots` and `/{botId}`         | Register, list and manage accounts. Return `connectedAgentIds` for links. Keep the stored collection of policies private to the server. |
| `/gateways/telegram/bots/{botId}/assignments`    | Read the bot's reservations and effective audiences at one revision for previews.                                                       |
| `/agents/{agentId}/telegram/connections`         | List this agent's connections across bots. POST with `botId` and `revision` to connect.                                                 |
| `/agents/{agentId}/telegram/connections/{botId}` | Read or patch this pair. DELETE with the required `revision` query parameter to disconnect.                                             |
| `/check` relative to a bot or connection         | POST for shared checks on a bot or shared plus pair-specific checks on a connection.                                                    |
| `/discoveries` relative to a connection          | Start detection, then read or cancel by challenge ID. Confirm through the same connection's PATCH.                                      |

Use distinct schemas for stored snapshots, public accounts, connections and assignment summaries. Accept only `token` for registration and `revision` plus `token` for replacement. Remove `enabled` from account reads and reject it on account writes, including token rotation. Derive agent lists from the current bot rows so no second copy of policy can drift. The client and HTTP dispatcher must bind `agentId`, `botId` and `discoveryId` by name. Publish operation-specific errors and parameters for both route families in OpenAPI. Remove the bot-scoped connection batch and discovery routes from the server, client and reference together.

#### Save or move an assignment

A connection PATCH can send just `{"revision":4,"enabled":true}`. For a move, PATCH the receiving pair with its complete intended settings and an explicit `moves` list. For example, this request moves topic 8 from the named source to a previously empty destination. It leaves the destination's enabled state unchanged.

```json
{
  "revision": 4,
  "settings": {
    "busy": "steer",
    "steering": { "who": "author", "triggers": ["mention", "original"] },
    "whoCanApprove": { "kind": "everyone" },
    "private": { "enabled": false, "users": [] },
    "groups": [
      {
        "chatId": "-100",
        "topicScope": "selected",
        "topics": [{ "topicId": "8" }],
        "audience": { "kind": "selected", "users": ["12"] },
        "response": "addressed"
      }
    ]
  },
  "moves": [
    {
      "fromAgentId": "ea447384-1458-43b1-8c8a-6642f5ab770c",
      "kind": "topic",
      "chatId": "-100",
      "topicId": "8"
    }
  ]
}
```

1. Load the complete bot inside the write transaction and check its revision. Verify each distinct transfer against the saved owner of that exact claim and the destination's proposed settings. An All topics fallback does not own an explicit topic claim.
2. Derive the minimal source changes on the server. Remove one private ID or explicit topic, or change the source group's scope from all to selected while preserving its defaults and explicit topics. The caller never submits other agents' policies. Without a matching move, a collision remains a conflict.
3. Validate final ownership across all pairs before committing. Return a typed `error.conflict` with kind, relevant location IDs, `ownerId` and competing `agentId`. Never echo settings, tokens or challenge secrets in errors.
4. Persist the candidate, advance the shared revision once and reconcile affected routes in the same transaction. Notify the reader only after commit. Separate disconnect and reconnect requests would briefly expose a restricted topic to All topics.

#### Scope checks and detection

Run shared checks once per request. A connection check adds only the selected agent's location and steering checks. Bind discovery creation, lookup, cancellation and confirmation to both path IDs. A confirmation permits only the observed change on the original revision. Validate its kind and scope and consume it in the same transaction as the settings update. Reject transfers and enablement during confirmation. A saved connection can request detection before activation.

### 4. Preserve route identity and isolate delayed work

Derive ordinary polling from `connections.some(connection => connection.enabled)` at startup and after committed edits. A separate account flag could disagree with the connection settings. Share one reader, cursor and receipt log per bot because multiple readers would compete for the same updates.

- When the first connection is enabled, start the reader or reuse the setup reader. Report `connecting` until ready, then `polling`. Refresh the policy after edits and discard stale results without resetting the cursor.
- When the last enabled connection is disabled or removed, stop ordinary input and output and report `idle`. With no enabled connections, run the reader only for waiting discovery challenges. Match setup commands without dispatching messages, reactions or reviews. Stop when no challenge awaits a match.
- Report polling failures as `error` with a safe diagnostic. If the credential key cannot be read, stop processing until credentials are restored. Determine polling from the saved connections after recovery.

Record a fresh activation time for each connection on enable or re-enable. Reject input sent before the selected connection's activation even if another connection kept the reader running. Preserve activation times across unrelated edits, token rotation and restarts. Polling status never grants access.

Compare old and new ownership for every active location on the changed bot. Keep the existing unique active location index. Use the existing conversation ID to distinguish successive assignments, including a move away and back.

| Event                               | Action                                                                                                                                 |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Same owner and environment          | Retain history. Revalidate queued requests and pending decisions against current rights.                                               |
| Connection disabled                 | Keep assignments. Cancel active work, invalidate decisions and suppress pending output for affected routes. Preserve eligible history. |
| Assignment removed or owner changed | Retire the affected mapping and session, cancel work and retain the audit. Start fresh on the next admitted message.                   |
| Permanent environment lock          | Follow the existing agent lock and retirement behavior. Never release a reservation implicitly.                                        |
| Same-bot token rotation             | Invalidate old reader credentials. Preserve policies, eligible mappings and progress.                                                  |

Use the bot revision for optimistic edits. Scope interactive review validity to the originating route and its effective permissions so an unrelated connection edit does not revoke buttons or regenerate notices. Recheck live authority after asynchronous membership checks. Retain the single winning decision shared with Chats. Suppress stale output by original route, including pending commands or availability notices that have no conversation yet. Record their selected owner at enqueue time and invalidate pending rows during transitions. Do not retry an uncertain send or transfer a queued request to a successor.

### 5. Open an agent from the Agents table

Follow the [AgentConnect agent detail layout](https://github.com/agentconnect-md/agentconnect/blob/03722f45b5b6ea0d0924e8cc5feb005f47461bd0/packages/web/src/components/console/views/AgentDetailView.tsx#L1335-L1575) for the capabilities Gateway supports. Link the agent name to `#/agents/{agentId}`. Keep the table's search, filters and quick actions. In the detail header show the name, ID, availability, daemon, runtime, integration summary and chat count. Reuse the filtered Chats link, **New chat** action and confirmed deletion flow.

Use linked tabs with the current page marked for assistive technology. Parse agent tab and bot parameters separately from chat filters in `navigation.ts`. Preserve the selection through reload and browser history.

| Agent link                       | Content                                                                                                                                                                                                 |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `#/agents/{agentId}`             | **Integrations** opens by default. Put bot cards and **Connect bot** on the left and **Recent chats** with a link to all chats for this agent on the right. Stack them in that order on mobile.         |
| `#/agents/{agentId}?bot={botId}` | Open the matching connection on **Integrations**. Show a missing connection if the pair no longer exists. Never silently select a different bot.                                                        |
| `#/agents/{agentId}?tab=config`  | **Configuration** shows **Basics** (name and ID) and **Environment** (daemon, runtime and workspace) cards. **Edit** opens the existing agent dialog, preserving rename, repair and chat lock warnings. |

Use the existing agent and conversation reads. Request recent conversations by agent ID, show the newest first and preserve the source and read-only state on links into Chats. Load chats, bots and agent details independently so a Telegram failure cannot block environment repairs.

### 6. Manage connections on Integrations

Keep the current agent fixed. Use the UI kit `Select` for **Connect bot** and `DropdownMenu` for action menus. List registered bots by username and numeric ID, excluding only those already connected to this agent. If no bot is available, link to **Add bot** and provide a return path to the agent. Registration never connects a bot implicitly. Require an available agent for a new connection.

Build cards from the agent's connection list and match each `botId` to its account for the verified identity, status and link. Show shared polling status, connection state and private user, group and topic coverage separately. Put settings, detection, readiness, enable, disable and disconnect on the card. Reuse the Telegram editor with one draft per selected pair. Bind drafts, checks and confirmations to both IDs and the saved bot revision. Discard late results after navigation and require fresh review after a stale edit.

Fetch the read-only assignment summary when reviewing a change. Before enabling a connection, show its agent, effective audience and topic exceptions. Confirmation activates that connection in one PATCH. Match its revision to the draft and overlay the proposed claims for this pair only. Use the same scope keys as the server. Label inheritance with the actual connection or group. Preview exact exceptions on All topics rows, including disabled or unavailable owners. Show conflicting owners and review both sides of a move before one atomic save. Before releasing an exception, including on disconnect, show the successor and audience or that access ends. Refresh affected reads after a write.

### 7. Keep Telegram focused on the bot account

Preserve `#/gateways/telegram` and `#/gateways/telegram/{botId}`. Support token-only registration without agents, token replacement, removal and shared health. Show **Idle** when there are no enabled connections and direct operators to **Integrations** for activation. Keep **Connected agents** as compact links by name and ID to the matching agent cards. Link to Agents when empty.

Call the bot check from Telegram and the pair check from its agent card. If an agent is unavailable, keep its page accessible for repair. If the agent lookup returns `agent_not_found` and the individual pair GET succeeds, open a limited view for disable or reviewed disconnect. A network failure alone is insufficient evidence of deletion. Never recreate the agent or release an assignment on navigation.

## Risks / Trade-offs

- A broad rule might silently absorb a disabled exception. Retain ownership until explicit removal and test the disabled and unavailable cases separately.
- A legacy group can supply inherited values to several destination agents. Copy its effective defaults into each destination's local group rule and compare decisions before and after migration. Later edits intentionally stop propagating across agents.
- One shared revision can reject a concurrent independent edit. Show the conflict and reload without automatically overwriting the other operator's changes.
- A pre-release client can submit outdated settings. Reject the old shape explicitly and publish the dashboard, reference and client migration examples together.

## Migration Plan

1. Stop the gateway, back up the database and protect the matching `telegram.key` separately. Ship the dashboard and server together. Update external management clients before resuming automation.
2. Inside the SQLite startup transaction in `store.ts`, identify the stored policy version before strict reads or polling. Parse both prior formats with migration-only schemas. For a single legacy policy, create one connection per distinct default, group or topic target. Give each the old bot's enabled state and, if enabled, its activation time.
3. For that single-policy format, copy bot behavior defaults into each connection. Copy the full private rule only to the former default agent. For every group, create a local group on its effective agent with its original scope. Partition explicit topics by their effective agent. For any other destination copy the parent group values into a **selected topics** rule containing only its assigned topics. Strip nested agent IDs. Keep explicit overrides, empty selections and blocked targets. Merge repeated references to the same pair. Never create an extra All topics rule.
4. For version 2 accounts with existing connections, keep each policy intact and set its enabled state to `oldBot.enabled && oldConnection.enabled`. For enabled pairs retain the later of the previous bot and connection activation times. Clear activation times for disabled pairs. Preserve reservations even when the previous bot switch was off.
5. For both formats remove the account switch and stop reading the bot activation time. Derive initial status from the resulting connections. Preserve credential material, offsets, receipts, histories and valid routes. Keep connection ownership for cleanup and review actions. Expire unscoped discovery challenges. Revalidate pending work under normal restart rules and suppress unverifiable legacy deliveries. Commit policy version 3 with the conversion and use it for new accounts. On failure roll back before polling with a safe diagnostic. Subsequent startups skip conversion.
6. Verify both prior formats with fixture tests covering each previous switch combination, private users, explicit and unlisted topics, General, ordinary groups and a second restart. For rollback stop the new gateway and restore the old binary with its matching database and key. If new traffic has already been processed, reconcile receipts and pending effects before resuming to avoid replay from a stale backup.
