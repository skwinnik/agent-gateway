# Proposal

## Why

A fresh daemon needs a separately installed ACP program and host credentials before an operator can chat. Shipping Pi with the daemon lets operators configure a working assistant from Gateway and reuse the same instructions feature with external ACP programs.

## What Changes

- Include a checkable, read-only Pi runtime in the daemon npm package, Docker image and installed service. A clean host can run it without installing Pi, editing a launch file or supplying a path.
- Offer **None** and **Host path** for every runtime on every daemon. New agents default to **None**. Only **Host path** requires an absolute path on the selected daemon.
- Keep the Providers and named key screens focused on endpoints, authentication and credentials. Remove references to Pi and daemons from their interface text.
- Let operators manage OpenAI-compatible endpoints, authentication formats, additional HTTP headers and multiple named keys in Gateway. Pi calls the endpoint directly from the trusted daemon host.
- In Add agent and Edit agent, offer the models the selected daemon can list for the chosen Pi provider and key. Keep manual ID entry for unlisted models and endpoints without a usable list.
- Offer optional instructions for every runtime. Show which of Append and Replace the program supports. If it supports neither, prefix only the first prompt of a new ACP session with the instructions.
- Freeze instructions when a Web or Telegram conversation starts. Editing instructions leaves existing chats usable with their original instructions, without change warnings.
- Retain external launches, host authentication and ordinary turns across mixed versions. Negotiate extended features before using them.
- Leave MCP connections and grants, managed memory, skills, provider restrictions by daemon, key pooling and inference proxying outside this change.

## Capabilities

### New Capabilities

- `domain/model-providers` lets operators manage reusable providers and named keys.
- `system/model-provider-api` defines provider and key management, model listing, validation and secret handling.
- `system/pi-runtime` defines the bundled ACP program, direct model access and session isolation.

### Modified Capabilities

- `domain/runtime-onboarding` makes Pi available immediately and exposes prompt support.
- `domain/gateway-agents` adds Pi model selection from a provider list or by ID and gives every agent the same workspace choices and optional instructions.
- `domain/agent-chats` preserves the workspace choice and instructions at conversation creation and explains fresh context, file access and provider authentication.
- `system/telegram-delivery` explains what starting fresh sends without disclosing private instructions to Telegram participants.
- `system/gateway-agent-api` exposes the workspace choice independently of model selection on agent reads and writes.
- `system/runtime-discovery` separates installed Pi from editable definitions.
- `system/runtime-management-api` exposes built-in identity, check results and mutation rules.
- `system/acp-connection` records supported instruction modes during checks.
- `system/daemon-connection` negotiates workspace support and model listing, scopes instructions to chats and limits credentials to the selected host and operation.
- `system/acp-sessions` resolves the working directory and applies the conversation's instructions on creation and recovery.
- `system/daemon-service` keeps the full distribution usable after installation and upgrade.
- `system/release-distribution` verifies Pi in packaged and containerized releases.

## Impact

Operators can connect a new daemon, add a provider, choose a Pi model and start a chat entirely from the dashboard. They can select a model without copying its ID even when only the selected daemon can reach the endpoint. They can refresh the list or keep a saved ID that the provider no longer lists. Listing sends no prompt and leaves existing agents and chats unchanged.

All enrolled hosts remain trusted. Choosing a provider and any required key can now send those credentials to the selected daemon before the agent is saved. The daemon uses them in memory to list models. For chat turns it passes them only to the selected Pi process.

Add agent and Edit agent offer the same workspace selector for Pi and external programs. Agents and Chats display **None** on its own, without a path or explanation. Existing agents keep their settings, history and chat access. Saved absolute paths remain Host path bindings.

If authentication fails, Chats directs operators to Providers for Pi or to the daemon account for external programs. Web and Telegram confirmations explain that a fresh session receives the pending message with any original chat instructions and no earlier history.

The change touches Gateway storage, management API, dashboard and Storybook, the shared protocol, daemon CLI and service, and release verification. The Pi integration lives in `apps/daemon` with its own entry point. The daemon launches Pi as an ACP child process. The two public npm packages and Docker images remain the distribution channels.

Add `public-docs/providers.md`. Update `public-docs/overview.md`, `public-docs/daemon-setup.md`, `public-docs/runtimes.md`, `public-docs/agents.md`, `public-docs/chats.md`, `public-docs/telegram.md`, `public-docs/management-api.md` and `public-docs/releases.md` for setup, trust, model listing and manual entry, workspace selection, temporary file lifetime, instruction delivery, recovery and upgrades.
