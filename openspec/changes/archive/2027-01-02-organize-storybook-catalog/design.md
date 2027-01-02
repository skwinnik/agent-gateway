# Design

## Context

The [proposal](proposal.md) covers the motivation. The current Storybook index contains 177 page stories across eight titles and 26 UI Kit stories. Each page file declares one title, so a single file can mix a list, several tabs and dialogs. The order in `apps/gateway/.storybook/main.ts` still treats Runtimes as a peer of Daemons and omits Providers, MCP and Navigation.

The [catalog requirements](specs/system/dashboard-catalog/spec.md) concern how developers find a story. The existing `page()` helper already owns the dashboard route, fresh preview session, preparation steps and Backend changes.

## Goals / Non-Goals

**Goals**

- Make a new state easy to place by looking at the screen that opens.
- Keep the data and interactions that distinguish similar previews, including failures that succeed on retry.

**Non-goals**

- Changes to production navigation, routes, controls, mock transport or toolbar behavior.
- Model search or reasoning effort from [#40](https://github.com/skwinnik/agent-gateway/issues/40). Its future states are a contributor example only.
- Legacy Storybook URLs, a custom search interface or a permanent migration registry.

## Decisions

### 1. Group by the visible destination

Use **Pages / area / screen / state**. A tab or dialog can serve as the screen. Keep a single action with its parent screen when the state name alone identifies it, such as **Daemons / Runtimes / Add runtime**. Extra levels for every button would make browsing slower. Shared navigation goes directly under **Pages / Navigation**.

| Area in sidebar order | Screen groups                                                                      | Placement examples                                                                                                                        |
| --------------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Daemons               | List, Runtimes                                                                     | Keep add and delete daemon states with the list. Start Runtimes with Configured.                                                          |
| Providers             | List, Keys                                                                         | Keep provider forms with the list. Group Add key, Rotate key and removal conflicts under Keys.                                            |
| Agents                | List, Add agent, Gateways, Integrations, Configuration, Edit agent                 | Keep the untouched form separate from Built-in and External. Rebind opens Edit agent.                                                     |
| Chats                 | List, Conversation, MCP review, Runtime debug                                      | Keep New chat with the list. Separate ordinary permission prompts from MCP reviews.                                                       |
| Telegram              | Bots, Add bot, Bot registration, Configure, Agents, Token rotation, Users & Groups | Distinguish the ready-for-review row from the open review dialog. Rename Failed Read to Load failed under Users & Groups.                 |
| MCP                   | Servers, Add server, Configure, Agents                                             | Keep edit and delete with Configure. Distinguish a failed check from a failed refresh with retained tools.                                |
| Navigation            | Direct states                                                                      | Label the Providers example as the expanded sidebar with Providers selected. Preserve the rail, Telegram menu and mobile drawer examples. |

Use the route **and** the prepared view to classify a story. The Telegram file includes 15 agent views. Group connection settings, assignment reviews, connection switches and registration opened from an agent under **Agents / Gateways**. Identify the retained connection as a deleted-agent state because the regular tabs are absent. The agent's **Integrations** tab controls MCP access. A tool request that opens a conversation belongs under **Chats / MCP review**. Grouping by the fixture provider would scatter these workflows.

### 2. Let Storybook index the screen names

Give each screen its own `*.stories.tsx` module with a literal default title and named story exports beside the relevant gateway feature. Use explicit display names for sentence case and terms such as **MCP**, **OAuth** and **Manual model ID**. Putting the screen in the title keeps it searchable without repeating it in each state name.

Set area and screen order in the existing `storySorts` configuration. Within each screen, declare the usual state first, then variations, loading and failures. Check the generated order and the actual sidebar. Alphabetical sorting would place Empty before Populated. A central list of every state would require a second edit for each new story.

### 3. Share setup while keeping each visit independent

Keep screen-specific setup beside its stories. Move builders used by multiple files, such as Telegram management data and chat thread setup, into typed modules under `apps/gateway/src/catalog/`. Keep the existing story discovery globs and UI Kit modules. Importing one story file from another would couple otherwise independent groups.

Continue to create fresh data in `page({ data, route, prepare, backend })`. Keep each story's setup actions, waits, default connection and viewport overrides, including the mobile drawer. A failed model lookup must fail again on a fresh visit after **Refresh models** succeeds. Reusing a mutable fixture across visits would lose this behavior.

### 4. Migrate links once

Let Storybook derive IDs from the new titles and exports. Old bookmarks can expire. Aliases would add maintenance and risk duplicate search results. Use the generated IDs for documentation and the example iframe URLs in `apps/gateway/src/catalog/page.spec.ts`. Dashboard hash routes remain independent of Storybook IDs.

## Risks / Trade-offs

- **A missing scenario can be hidden by an extra story.** Compare old and new index entries by the route, fixture variation, preparation and globals they represent. Use totals as a cross-check only.
- **Similar previews can conceal different starting states.** Check the bot request row and review dialog separately, and compare the labelled navigation example with the Providers list.
- **A valid story URL can open the wrong view.** Verify the visible dialog, selected tab or conversation in a fresh browser tab and again after reload. Test a connection change without losing the current view.

## Migration Plan

1. Capture the current Storybook index and map each entry to its destination during the move. Keep this comparison local to the migration.
2. Ship the new titles, ordering, setup modules, test examples and contributor links together. Validate the final index and browser behavior against the [tasks](tasks.md).
3. If rollback is needed, revert those changes together to restore the previous titles and links. No application data migration is involved.
