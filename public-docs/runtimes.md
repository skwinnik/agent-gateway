# Configure runtimes on a host

A new daemon lists **Built-in** as `builtin:pi` before enrollment. You can check it without installing software or configuring a provider. The built-in runtime has no native file editing tools. For a live chat, configure a provider in Gateway and select a model on the agent.

Add an external runtime for each other ACP program you want to launch. Only external runtimes offer **Edit** and **Remove**. An external program named `pi` remains separate from `builtin:pi`.

## Use connected services

For [MCP tools](mcp.md), upgrade Gateway and the daemon and allow the
[MCP registration offer](daemon-setup.md) through your proxy. External programs
must accept a stdio MCP server during ACP session setup. The daemon supplies its
own adapter over a private session socket. Remote credentials stay on Gateway.
No separate MCP installation is required.

For **Built-in**, choose a model that supports streamed tool calls through
the [provider](providers.md). The model sees enabled names, descriptions,
input schemas and results. Calls can change external data. Built-in still
ignores local extensions and provides no native shell or file operations.

A successful runtime check verifies initialization only. Try a read-only tool
in a new chat. A program may ignore the supplied server or ask for its own
approval. If setup fails, check runtime support before retrying.

A restored session receives the current tool list. An already running program
may need a new chat to see additional tools. Revocation applies immediately,
even when the program remembers an older list. A fresh context starts without
the earlier conversation.

## Manage runtimes in a worktree

From the [gateway worktree](daemon-setup.md#use-the-local-daemon-build), list or configure the default daemon's runtimes. These commands also work offline.

```sh
pnpm dev:daemon runtimes list
pnpm dev:daemon runtimes configure
```

For a daemon created through **Add daemon**, use the ID shown after registration. You can also [look it up in the daemon records](management-api.md#create-and-inspect-a-daemon).

```sh
pnpm dev:daemon --id '<manual-id>' runtimes list
pnpm dev:daemon --id '<manual-id>' runtimes check
```

The default daemon keeps `runtimes.json`, `runtime-checks.json` and managed binaries under `.dev/daemon/`. Manual daemons use `.dev/manual/<id>/`. The dashboard and CLI share the selected daemon's files. With no runtime file, the list contains only **Built-in**. External ACP programs still see your real home directory and provider sign-ins.

The account paths below apply to the regular CLI and service.

## Transfer settings from a canary build

If your daemon account has an `agents.json` file from an earlier canary, transfer it before adding runtimes. The new daemon reads only `runtimes.json`. If only **Built-in** appears, your external entries may still need to be transferred. For a fresh installation, skip to [the dashboard](#use-the-dashboard) or [the daemon CLI](#use-the-daemon-cli).

1. Pause automation, [update the gateway and proxy](daemon-setup.md#start-the-gateway) and stop the old daemon. Work in the daemon account's `~/.agent-gateway/` directory or its persistent container volume. Make a private backup. Keep the directory at mode 0700 and the files at 0600, owned by that account.
2. Copy the contents of `agents.json` into a new private `runtimes.json`. Change only the top-level key from `agents` to `runtimes`. Keep IDs, command paths, arguments, environment variables and source details. If the destination already exists, merge the entries by ID and review any conflicts before saving. Keep each ID once.
3. To retain last check results, copy `agent-checks.json` to `runtime-checks.json` if the destination is absent. Only unchanged definitions with matching IDs keep their results. Leave `config.json`, the old files and any referenced programs under `agents/` in place.
4. Upgrade the daemon and CLI. Change the command group in scripts from `agents` to `runtimes` and [update HTTP clients](management-api.md#manage-runtimes-on-one-connected-host). Restart the daemon and compare the IDs and check results in the dashboard and [CLI list](#use-the-daemon-cli) before resuming automation.

To roll back, pause writes, stop the daemon and back up the new files. Restore both earlier builds, their proxy settings and clients. Use the original files or merge later edits back under the `agents` key. Keep every directory referenced by a saved command.

## Use the dashboard

1. On **Daemons**, search for the host by name or paste its ID if names repeat. Select the host name or click its row to open **Daemon details**. Wait for the host to come online. Older hosts may need an upgrade.
2. For **Built-in**, skip to step 4. For an external program, choose **Add runtime** and enter a **Runtime ID**. Use **Detected** to scan installed programs and **Rescan** to pick up changes. Use **ACP Registry** to search available distributions and see missing prerequisites. Use **Custom** for your own executable, literal arguments and environment variables.
3. Choose **Review**. Check the host, runtime ID, command or package and any download notice. **Cancel** leaves the host unchanged. **Add and check** executes the program under the daemon account and saves the runtime if initialization succeeds.
4. Under **Configured runtimes**, hover over a status, focus it with Tab or press and hold it on a touch screen to [read the result](#interpret-a-check). Inspection and **Refresh** read the last results without launching programs.
5. **A check runs the program under the daemon account.** Click or tap **Ready**, **Error** or **Unknown** to check that runtime. Its status shows **Checking** until the result arrives. Choose **Check all** to run each check in turn.

The **Status** column shows each runtime's latest check result. On narrow screens the command wraps below the runtime name. Choose **Daemons** in the header to return to the host list.

External runtimes have pencil and trash icons to the right of the status. Use the pencil to supply new settings for the same ID. **Save and check** replaces all settings if the check succeeds.

**Removing a runtime affects every agent using that ID on this daemon.** Once the gateway confirms removal, those agents become unavailable immediately and all their existing chats become permanently read-only, including archived chats. Choose the trash icon, then **Remove runtime**, to delete the selected runtime.

### Recover after removal

After a local edit or daemon CLI removal, the gateway records the loss on its next successful runtime list that omits the ID. Choose **Refresh** in the dashboard to request that list. A failed read or check leaves bindings intact. If a removal reply was lost, refresh before deciding what to do next.

If you remove and recreate the ID locally between lists, the gateway cannot detect the gap. Once the gateway has seen the loss, recreating the ID alone cannot restore access. In **Agents**, edit each affected agent and explicitly save a valid daemon, runtime and workspace. Start a new chat to use the repaired binding. Earlier chats stay locked.

For the same actions from a script, see [Manage runtimes over HTTP](management-api.md#manage-runtimes-on-one-connected-host).

## Edit runtimes directly

Use the account's `~/.agent-gateway/runtimes.json`. Keep the directory private (0700) and the file owned by the account (0600), without links. Leave `config.json` for enrollment. The file contains only external definitions. Leave out `builtin:pi`. A missing file leaves **Built-in** available.

Replace the example executable with a program you trust.

```json
{
  "runtimes": {
    "work": {
      "command": "/opt/tools/my-agent",
      "args": ["acp"],
      "env": { "AGENT_PROFILE": "work" }
    }
  }
}
```

Choose a unique ID of 1–64 lowercase letters, digits, hyphens or underscores. Start with a letter or digit. Two IDs can use the same executable. Use an absolute path or a command name. Supply each argument separately. Environment names start with a letter or underscore and can also contain digits after the first character. Values are strings. Both settings are optional.

The next operation reads your edits without a restart. Fix duplicate keys, invalid entries or permissions before continuing. Avoid editing during a save. The daemon checks for changes before committing, but an editor can race the final file rename.

## Find installed programs

A scan looks for Hermes ACP, OpenCode with its ACP subcommand, Codex ACP and Claude Agent ACP. A base Codex or Claude CLI gives you an adapter suggestion. Scans run offline and execute nothing.

The daemon searches absolute PATH entries, `~/.local/bin`, its Node directory, Homebrew's `/opt/homebrew/bin` on macOS and system directories. It skips relative paths, project package bins and temporary npx paths. Use an absolute path for tools installed elsewhere.

## Choose a Registry distribution

Browsing the [stable ACP Registry](https://agentclientprotocol.com/registry) fetches metadata only. Before confirming, check the publisher, source, version and host requirements. Only run software you trust. It gets the daemon account's permissions. If a selection changes, refresh and review it again.

| Distribution | What happens when you confirm                                                  |
| ------------ | ------------------------------------------------------------------------------ |
| npx          | Requires npx and Node. The runner can download an npm package into its cache.  |
| uvx          | Requires uvx. The runner can fetch a Python package into its cache.            |
| Binary       | Downloads the compatible macOS or Linux build for the host CPU and Linux libc. |

An explicit package pin takes precedence. Otherwise the entry version supplies the pin. For example, the npm package `@owner/example` at entry version `1.2.3` becomes `@owner/example@1.2.3`. A Python pin of `example==1.0.0` becomes `example@1.0.0`. Runners manage their own caches and can need network access again. A new Registry release leaves your saved version alone.

The daemon checks a supplied SHA-256 digest before unpacking. Without a digest, you rely on the download source. Each installation gets a private directory under `~/.agent-gateway/runtimes/`. Later checks use the saved executable. Removing a runtime keeps installed software and runner caches. Check for other runtimes using the same files before deleting them yourself.

## Choose a workspace

Every runtime on every daemon offers the same two choices.

- **None** is the default. Each new session starts in its own empty temporary directory on the daemon. Reconnecting or recovering the session reuses its path. The OS or a container replacement can clear the files. A confirmed fresh start gets a new directory.
- **Host path** uses an existing absolute directory such as `/srv/app`. Give the daemon account read and traversal access. Grant write access only where needed. Sessions using the same path share its files, even after a fresh start. The daemon never creates or removes this directory.

A workspace sets the working directory. External programs retain the daemon account's other permissions. The built-in runtime has no native file tools in either mode. A missing host directory or unsafe temporary location fails with `workspace_unavailable`. Check the path and permissions on the daemon.

## Prepare a runtime for live chats

A live send can incur provider charges. Check **Built-in** directly in the runtime list. If authentication fails for this runtime, review the selected key and proxy headers under **Providers**.

External programs can modify files with the daemon account's permissions. Only run programs you trust. ACP permission requests cover operations the program asks you to review. The program can also act without asking.

1. Install the ACP v1 program and configure provider access under the account that runs the daemon. Use the provider's host login or service configuration. Keep secrets out of chat messages.
2. Activate the runtime's status button to test initialization. A program that only answers initialization can pass this check and still fail to open a session.
3. Choose a [workspace](#choose-a-workspace). For **Host path** in a container, verify the path inside the container.
4. Open [Chats](chats.md), verify the target and send a short message. If you see `auth_required`, finish provider setup on the host. The dashboard cannot sign in for you.

Each chat uses a separate process while active. The daemon keeps up to four live processes and retires idle ones after 15 minutes or sooner to free capacity. It tries native session recovery on the next send. Changing a runtime's launch settings or losing its private binding file can require a fresh context. Check the pending message before confirming.

## Interpret a check

The dashboard shows **Unknown** until the daemon has a result for the current settings. **Ready** confirms ACP v1 compatibility. For **Error**, hover, focus or press and hold to read the failure code and message. A short tap starts another check. The daemon keeps the last check result across page reloads and restarts in the account's private `~/.agent-gateway/runtime-checks.json`. Changes to other runtimes leave that result intact. Check the runtime again after updating the program or its execution environment.

A successful check means the program answered ACP v1 initialization over stdio. The daemon closes it immediately, without opening a session, prompting a model or starting sign-in. Advertised capabilities and login methods do not establish provider access.

A current check reports **Append** to extend the default instructions, or **Append** and **Replace** when the program can also replace them. The built-in runtime supports both. With neither mode, the daemon puts the instructions before the first message of each new session. Failed, stale and older checks without capability data leave support unknown. Choose the status button to check again.

| Result                                     | What to do                                                                                                                                       |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `launch_failed`                            | Check the executable, interpreter, permissions and service search path.                                                                          |
| `incompatible_version` or `protocol_error` | Check that the selected adapter speaks ACP v1 and writes only protocol messages to stdout.                                                       |
| `auth_required`                            | Configure provider access yourself in the account, service or container that runs the daemon.                                                    |
| `output_limit` or `timeout`                | Check diagnostics locally, package availability and startup time. The daemon limits output to 1 MiB and allows 90 seconds including acquisition. |
| `stale_revision` or `selection_changed`    | Refresh the list or source and review the current settings.                                                                                      |
| `outcome_unknown`                          | Read the saved list again before retrying. The previous request may have finished.                                                               |

A failed check leaves earlier settings in place. Failure of a runtime does not change the host's connection status.

## Use the daemon CLI

With the daemon CLI on your PATH, open the interactive wizard from the account that will run the program.

```sh
agent-gateway-daemon runtimes configure
```

Check **Account**, **Home** and **Mode** above the list of configured runtimes.
Select **Built-in** and choose **Check Built-in** to test the read-only runtime. Use the arrow keys to move and **Enter** to select. Press **Esc** to go back or exit from the list.

1. Select **Add runtime** and enter a unique **Runtime ID**. To replace a runtime, select the existing runtime and choose **Replace runtime**. This keeps the ID and replaces all its settings if the check succeeds.
2. Choose a source.
   - **Detected** lists installed programs. Select **Rescan** to refresh the list or choose a program marked **ACP adapter missing** to find its adapter in the Registry.
   - **ACP Registry** lets you filter the list by typing a name or distribution.
   - **Custom** lets you enter an executable, add arguments and environment variables individually, then select **Review command**. Environment values stay hidden.
3. Review the ID, source and any download notice. For a Registry entry, check **Version**, the build or runner and any **Target**. For a command, check each numbered argument. **Add and check** or **Replace and check** runs the software under the displayed account. Type **y** and press **Enter** to proceed. Press **Enter** alone to cancel without running or saving anything.

Before removing a runtime, review [how removal affects agents and chats](#recover-after-removal). Select the runtime and choose **Remove runtime**. Check the ID, type **y** and press **Enter**. Installed software stays on the host. The wizard refreshes the list after each change.

List configured IDs, check one runtime or check all runtimes. These commands work without a terminal, including before enrollment. Use the ID in the list, including `builtin:pi` for **Built-in**. An external runtime named `pi` has its own ID and check result.

Each result starts with the runtime ID. Successful checks show ACP compatibility
and supported instruction modes. A failed check shows an error code and reason.
Checking all runtimes continues after a failure and exits with a nonzero status.

```sh
agent-gateway-daemon runtimes list
agent-gateway-daemon runtimes check builtin:pi
agent-gateway-daemon runtimes check work
agent-gateway-daemon runtimes check
```

Remove just the work runtime when you no longer need it.

```sh
agent-gateway-daemon runtimes remove work
```

## Check Telegram steering support

Steering requires an upgraded gateway and daemon and a compatible ACP v1 process. The gateway recognizes the host-owned fallback in Codex ACP 2.18.0 and Claude Agent ACP 0.120.1 when they advertise steering. Other versions need explicit support for the same fallback. A runtime check alone cannot confirm support. Inspect **Check readiness** after a live turn. Older session peers can run ordinary requests with Queue.
