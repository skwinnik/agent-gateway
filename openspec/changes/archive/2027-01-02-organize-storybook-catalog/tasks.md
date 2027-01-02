# Tasks

## 1. Establish the catalog order and migration baseline

- [x] 1.1 Before moving stories, capture Storybook's `/index.json` from `pnpm storybook`. Inventory each title, export, display name and ID. Check the starting counts against 177 Pages and 26 UI Kit stories and account for any intervening changes.
- [x] 1.2 Set the area and screen order in `apps/gateway/.storybook/main.ts` following the [design](design.md). Confirm Storybook starts with Pages before UI Kit and discovers both sets of stories.
- [x] 1.3 Split Daemons into List and Runtimes, and Providers into List and Keys. Check that the populated views precede variations, loading and failures. Open Add runtime and Rotate key and verify the intended dialogs.
- [x] 1.4 Keep the shared sidebar, rail, Telegram menu and mobile drawer directly under Navigation. Check the expanded sidebar with Providers selected, the collapsed MCP destination and the drawer's mobile viewport override.
- [x] 1.5 Update the dashboard preview instructions in `README.md` and the Daemons walkthrough, source links and title example in `docs/architecture.md`. Follow the links and reproduce the transition from **Daemons / List / Loading** to initial failure, then to connected data.

## 2. Separate agent and Telegram screens

- [x] 2.1 Extract shared agent and Telegram scenario builders into typed catalog modules as needed. Keep data fresh per visit. Verify that reopening a story after a simulated edit restores the original records.
- [x] 2.2 Split Agents into List, Add agent, Gateways, Integrations, Configuration and Edit agent. Open the untouched, Built-in, External and Manual model ID forms separately. Verify that Rebind opens the editor and that MCP tool filtering and access conflicts remain under Integrations.
- [x] 2.3 Move the agent views out of Telegram. Account for all 15 current entries, including the deleted agent's retained connection. Open Telegram connection settings and Review group move under **Agents / Gateways** and confirm the correct card or dialog opens without prior navigation.
- [x] 2.4 Group the remaining Telegram stories by Bots, Add bot, Bot registration, Configure, Agents, Token rotation and Users & Groups. Verify that Pending, Ready for review, the open review and Expired remain distinct. Check that **Users & Groups / Load failed** opens the directory failure.
- [x] 2.5 Add a short contributor example to `docs/architecture.md` showing where future filtered and empty model search results from [#40](https://github.com/skwinnik/agent-gateway/issues/40) would go. Link the actual Add agent story file and verify the example uses its title, naming and ordering convention.

## 3. Separate conversation and MCP server screens

- [x] 3.1 Split Chats into List, Conversation, MCP review and Runtime debug. Reuse the thread setup and check that streaming, queued, failed, Telegram read-only, permission, MCP review and open debug states retain their distinct starting views.
- [x] 3.2 Update the example chat IDs in `apps/gateway/src/catalog/page.spec.ts` from the generated index. Run `pnpm test apps/gateway/src/catalog/page.spec.ts` and confirm cleanup still preserves the next selection and toolbar settings.
- [x] 3.3 Split MCP into Servers, Add server, Configure and Agents. Verify the disabled OAuth choice, a failed check, a failed refresh with retained tools and populated and empty agent lists. Check sentence case and acronym spelling in the sidebar.

## 4. Verify the complete migration

- [x] 4.1 Compare the final index with the baseline. Map every original scenario to one destination, checking its route, data, preparation and globals. Resolve missing or duplicate entries and check the final order against the design. Confirm UI Kit entries still resolve and no legacy aliases were added.
- [x] 4.2 In Storybook, browse the sidebar and search for **Add agent**, **Conversation** and **Bot registration**. Select **Model list failed**, **Permission requested** and **Pending** respectively. Open each copied URL in a fresh tab and reload with Backend connected. Check the failed lookup, chat history and prompt, and waiting request against the [spec delta](specs/system/dashboard-catalog/spec.md). Retry the model lookup successfully and reload to reproduce the failure.
- [x] 4.3 Switch a loaded conversation between Connected, Disconnected and Connected. Confirm history survives and updates resume. Check Connecting on a fresh list and switch between Desktop, Tablet and Mobile. Verify overrides persist across ordinary page stories and that restoring story defaults restores their starting behavior on reopening.
- [x] 4.4 Run `pnpm check` and `pnpm test` from the root. Resolve failures and verify active documentation and test references use current story paths.
